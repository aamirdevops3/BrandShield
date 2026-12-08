import React, { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowUpRight,
  Boxes,
  CheckCircle2,
  FileImage,
  Fingerprint,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  UploadCloud,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Definition,
  EmptyState,
  Field,
  InfoNote,
  Input,
  LoadingBlock,
  Modal,
  PageHeader,
  SearchInput,
  Select,
  StatusBadge,
} from "../components/ui";
import { useApiQuery } from "../lib/useApiQuery";
import { useSession } from "../lib/session";
import { useToast } from "../lib/toast";
import { ApiError, api, fileUrl, upload } from "../lib/api";
import { CsvUrlImportModal } from "../components/CsvUrlImport";
import { formatBytes, formatDate, label, timeAgo } from "../lib/format";

const PAGE_SIZE = 48;

const ASSET_TYPES = [
  ["product_photo", "Product photo"],
  ["campaign_image", "Campaign image"],
  ["logo", "Logo"],
  ["artwork", "Artwork"],
  ["textile_print", "Textile print"],
  ["design_drawing", "Design drawing"],
  ["product_description", "Product description"],
  ["other", "Other"],
];

export default function Assets() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { can } = useSession();
  const { toast } = useToast();
  const brandFilter = searchParams.get("brandId") ?? "";
  const brands = useApiQuery<any>("/brands");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [type, setType] = useState("");
  const [collection, setCollection] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  // Any filter change starts again from the first page.
  useEffect(() => setPage(0), [brandFilter, type, collection, debouncedSearch]);
  const assetsPath = useMemo(() => {
    const query = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
    if (brandFilter) query.set("brandId", brandFilter);
    if (type) query.set("type", type);
    if (collection) query.set("collection", collection);
    if (debouncedSearch) query.set("q", debouncedSearch);
    return `/assets?${query.toString()}`;
  }, [brandFilter, type, collection, debouncedSearch, page]);
  const assets = useApiQuery<any>(assetsPath);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    brandId: brandFilter,
    title: "",
    assetType: "product_photo",
    productUrl: "",
    file: null as File | null,
  });

  useEffect(() => {
    if (brandFilter) setForm((current) => ({ ...current, brandId: current.brandId || brandFilter }));
  }, [brandFilter]);

  useEffect(() => {
    if (selectedId) {
      const exists = (assets.data?.assets ?? []).some((asset: any) => asset.id === selectedId);
      if (!exists) setSelectedId(null);
    }
  }, [assets.data, selectedId]);

  // Filtering, search and paging happen on the server, so every asset is reachable, not just the first 200.
  const filtered: any[] = assets.data?.assets ?? [];
  const total = Number(assets.data?.total ?? filtered.length);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const submitUpload = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.file) {
      toast("Choose an image to upload.", "error");
      return;
    }
    setSaving(true);
    try {
      const data = new FormData();
      data.append("file", form.file);
      data.append("brandId", form.brandId);
      data.append("title", form.title || form.file.name);
      data.append("assetType", form.assetType);
      if (form.productUrl) data.append("productUrl", form.productUrl);
      await upload("/assets", data);
      toast("Asset uploaded, validated and fingerprinted.");
      setUploadOpen(false);
      setForm({ brandId: form.brandId, title: "", assetType: "product_photo", productUrl: "", file: null });
      assets.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not upload the asset.", "error");
    } finally {
      setSaving(false);
    }
  };

  const brandName = (id: string) => (brands.data?.brands ?? []).find((brand: any) => brand.id === id)?.brand_name;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Protected assets"
        title="Asset library"
        description="Private originals with perceptual fingerprints, version history and rights context. Images are never exposed to other tenants."
        actions={can("assets.manage") && (
          <div className="flex gap-2">
            <Button tone="secondary" onClick={() => setCsvOpen(true)}><Boxes className="h-4 w-4" aria-hidden /> Insert CSV</Button>
            <Button onClick={() => setUploadOpen(true)}><Plus className="h-4 w-4" aria-hidden /> Upload assets</Button>
          </div>
        )}
      />

      <div className="flex flex-wrap items-center gap-2">
        <select
          className="field w-auto min-w-44"
          value={brandFilter}
          onChange={(event) => {
            const next = new URLSearchParams(searchParams);
            if (event.target.value) next.set("brandId", event.target.value);
            else next.delete("brandId");
            setSearchParams(next);
          }}
        >
          <option value="">All brands</option>
          {(brands.data?.brands ?? []).map((brand: any) => (
            <option key={brand.id} value={brand.id}>{brand.brand_name}</option>
          ))}
        </select>
        <select className="field w-auto min-w-40" value={type} onChange={(event) => setType(event.target.value)} aria-label="Filter by asset type">
          <option value="">All asset types</option>
          {ASSET_TYPES.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select>
        <select className="field w-auto min-w-40" value={collection} onChange={(event) => setCollection(event.target.value)} aria-label="Filter by collection">
          <option value="">All collections</option>
          {(assets.data?.collections ?? []).map((entry: string) => <option key={entry} value={entry}>{entry}</option>)}
        </select>
        <SearchInput value={search} onChange={setSearch} placeholder="Search title, SKU…" className="w-full sm:ml-auto sm:w-64" />
      </div>

      {assets.loading && !assets.data ? (
        <LoadingBlock label="Loading asset library…" />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<ImageIcon className="h-6 w-6" aria-hidden />}
          title={brandFilter || type || collection || debouncedSearch ? "No assets match these filters" : "No protected assets yet"}
          description="Upload original product photos, campaign images, logos, artwork or textile prints. Supported: JPG, PNG and WebP up to 15 MB."
          action={can("assets.manage") ? <Button size="sm" onClick={() => setUploadOpen(true)}>Upload your first asset</Button> : undefined}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((asset: any) => (
            <button key={asset.id} type="button" onClick={() => setSelectedId(asset.id)} className="text-left">
              <Card className="h-full overflow-hidden card-hover">
                <div className="relative aspect-[4/3] bg-sand-100">
                  {fileUrl(asset.thumb_key) ? (
                    <img src={fileUrl(asset.thumb_key) ?? ""} alt={`Preview of ${asset.title}`} className="h-full w-full object-cover" loading="lazy" />
                  ) : (
                    <div className="flex h-full items-center justify-center"><ImageIcon className="h-8 w-8 text-slate-300" aria-hidden /></div>
                  )}
                  <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-1 p-2">
                    <StatusBadge value={asset.status} />
                    {asset.confirmed_matches > 0 && <Badge tone="green">{asset.confirmed_matches} confirmed</Badge>}
                  </div>
                </div>
                <div className="p-4">
                  <p className="truncate text-sm font-semibold text-ink-900">{asset.title}</p>
                  <p className="mt-0.5 text-[10px] text-slate-400">{brandName(asset.brand_id) ?? asset.brand_name} · {label(asset.asset_type)}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
                    {asset.sku && <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">{asset.sku}</span>}
                    {asset.collection && <span className="truncate">{asset.collection}</span>}
                  </div>
                  <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[10px] text-slate-400">
                    <span>{Number(asset.total_matches ?? 0)} candidate match{Number(asset.total_matches ?? 0) === 1 ? "" : "es"}</span>
                    <span>{formatDate(asset.created_at)}</span>
                  </div>
                </div>
              </Card>
            </button>
          ))}
        </div>
      )}

      {total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
          <span>
            Showing {page * PAGE_SIZE + 1}–{Math.min(total, (page + 1) * PAGE_SIZE)} of {total.toLocaleString()} assets
          </span>
          {pageCount > 1 && (
            <div className="flex items-center gap-2">
              <Button size="sm" tone="secondary" disabled={page === 0 || assets.loading} onClick={() => setPage(0)}>First</Button>
              <Button size="sm" tone="secondary" disabled={page === 0 || assets.loading} onClick={() => setPage((current) => Math.max(0, current - 1))}>Previous</Button>
              <span className="px-1">Page {page + 1} of {pageCount}</span>
              <Button size="sm" tone="secondary" disabled={page >= pageCount - 1 || assets.loading} onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}>Next</Button>
              <Button size="sm" tone="secondary" disabled={page >= pageCount - 1 || assets.loading} onClick={() => setPage(pageCount - 1)}>Last</Button>
            </div>
          )}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          [Fingerprint, "Perceptual fingerprints", "dHash and aHash signatures support similarity comparison across resizing and compression."],
          [ShieldCheck, "Private by default", "Originals live outside the web root and are served only to authorised tenant members."],
          [RefreshCw, "Version history", "Replace an asset without losing the prior checksummed version used in a review."],
        ].map(([Icon, title, body]) => {
          const Component = Icon as React.ElementType;
          return (
            <Card key={String(title)} className="p-4">
              <Component className="h-4 w-4 text-brand-600" aria-hidden />
              <p className="mt-2 text-xs font-semibold text-ink-900">{String(title)}</p>
              <p className="mt-1 text-[10px] leading-relaxed text-slate-500">{String(body)}</p>
            </Card>
          );
        })}
      </div>

      <CsvUrlImportModal
        open={csvOpen}
        onClose={() => setCsvOpen(false)}
        brands={brands.data?.brands ?? []}
        defaultBrandId={brandFilter}
        onImported={() => assets.refresh()}
      />

      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Upload protected asset"
        description="Supported formats: JPG, PNG, WebP · max 15 MB · max 40 megapixels. Files are validated before storage."
        footer={<><Button tone="secondary" onClick={() => setUploadOpen(false)}>Cancel</Button><Button type="submit" form="asset-upload" loading={saving}>Upload and process</Button></>}
      >
        <form id="asset-upload" onSubmit={submitUpload} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Brand" htmlFor="asset-brand">
              <select id="asset-brand" required className="field" value={form.brandId} onChange={(event) => setForm({ ...form, brandId: event.target.value })}>
                <option value="">Select brand…</option>
                {(brands.data?.brands ?? []).map((brand: any) => <option key={brand.id} value={brand.id}>{brand.brand_name}</option>)}
              </select>
            </Field>
            <Field label="Asset type" htmlFor="asset-type">
              <select id="asset-type" className="field" value={form.assetType} onChange={(event) => setForm({ ...form, assetType: event.target.value })}>
                {ASSET_TYPES.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
              </select>
            </Field>
          </div>
          <Field label="File" htmlFor="asset-file" hint="The original remains private; a WebP thumbnail is generated for review.">
            <input id="asset-file" type="file" required accept="image/jpeg,image/png,image/webp" className="field py-2 text-xs" onChange={(event) => {
              const file = event.target.files?.[0] ?? null;
              setForm({ ...form, file, title: form.title || (file ? file.name.replace(/\.[^.]+$/, "") : "") });
            }} />
          </Field>
          <Field label="Title" htmlFor="asset-title"><Input id="asset-title" required value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="Linen Overshirt — Sage" /></Field>
          <Field label="Product URL" htmlFor="asset-product-url" hint="Your original product page. Sent to the takedown form."><Input id="asset-product-url" type="url" value={form.productUrl} onChange={(event) => setForm({ ...form, productUrl: event.target.value })} placeholder="https://yourbrand.com/products/linen-overshirt" /></Field>
        </form>
      </Modal>

      {selectedId && <AssetDetail id={selectedId} onClose={() => setSelectedId(null)} onChanged={assets.refresh} canManage={can("assets.manage")} />}
    </div>
  );
}

function AssetDetail({ id, onClose, onChanged, canManage }: { id: string; onClose: () => void; onChanged: () => void; canManage: boolean }) {
  const detail = useApiQuery<any>(`/assets/${id}`);
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [file, setFile] = useState<File | null>(null);

  const replaceVersion = async () => {
    if (!file) return;
    setSaving(true);
    try {
      const data = new FormData();
      data.append("file", file);
      await upload(`/assets/${id}/versions`, data);
      toast("New asset version uploaded. The previous version is preserved.");
      setFile(null);
      detail.refresh();
      onChanged();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not upload a new version.", "error");
    } finally {
      setSaving(false);
    }
  };

  const asset = detail.data?.asset;
  return (
    <Modal open onClose={onClose} title={asset?.title ?? "Asset"} description={asset ? `${label(asset.asset_type)} · ${asset.width} × ${asset.height}px` : undefined} width="max-w-4xl">
      {detail.loading && !detail.data ? (
        <LoadingBlock />
      ) : !asset ? (
        <p className="text-sm text-red-700">{detail.error}</p>
      ) : (
        <div className="grid gap-5 md:grid-cols-[1fr_1.1fr]">
          <div>
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-sand-100">
              {fileUrl(asset.thumb_key) ? <img src={fileUrl(asset.thumb_key) ?? ""} alt={asset.title} className="w-full object-contain" /> : null}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <StatusBadge value={asset.status} />
              <Badge tone="slate">{label(asset.asset_type)}</Badge>
              {asset.sku && <Badge tone="teal">{asset.sku}</Badge>}
            </div>
            <div className="mt-3 space-y-1 text-[10px] text-slate-500">
              <p>Uploaded {formatDate(asset.created_at)} · {formatBytes(asset.size_bytes)}</p>
              <p className="break-all font-mono text-[9px] text-slate-400">SHA-256 {asset.checksum_sha256}</p>
              <p className="font-mono text-[9px] text-slate-400">dHash {asset.dhash} · aHash {asset.ahash}</p>
            </div>
            {canManage && (
              <div className="mt-4 rounded-xl border border-dashed border-slate-300 p-3">
                <p className="text-[11px] font-semibold text-ink-900">Replace image (new version)</p>
                <input type="file" accept="image/jpeg,image/png,image/webp" className="mt-2 w-full text-[10px] text-slate-500" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
                <Button size="sm" className="mt-2" loading={saving} disabled={!file} onClick={replaceVersion}>
                  <UploadCloud className="h-3.5 w-3.5" aria-hidden /> Upload version {(asset.current_version ?? 1) + 1}
                </Button>
              </div>
            )}
          </div>
          <div className="space-y-4">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-400">Rights and context</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{asset.description ?? "No description recorded."}</p>
              {asset.rights_notes && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[10px] leading-relaxed text-amber-900">{asset.rights_notes}</p>}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Definition term="Product URL">{asset.product_url ?? "—"}</Definition>
              <Definition term="Collection">{asset.collection ?? "—"}</Definition>
              <Definition term="Season">{asset.season ?? "—"}</Definition>
              <Definition term="Brand">{asset.brand_name}</Definition>
              <Definition term="Version">{asset.current_version}</Definition>
            </div>
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-400">Detections</h3>
              <div className="mt-1.5 divide-y divide-slate-100 rounded-lg border border-slate-200">
                {(detail.data?.detections ?? []).length === 0 ? (
                  <p className="px-3 py-4 text-[10px] text-slate-400">No candidate matches for this asset yet.</p>
                ) : (
                  (detail.data?.detections ?? []).slice(0, 6).map((detection: any) => (
                    <Link key={detection.id} to={`/detections/${detection.id}`} className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-50">
                      <div className="min-w-0">
                        <p className="truncate text-[11px] font-medium text-ink-900">{detection.domain}</p>
                        <p className="text-[9px] text-slate-400">{timeAgo(detection.discovered_at)} · {detection.is_mock ? "MOCK" : "manual"}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-semibold tabular-nums">{Math.round(detection.score)}</span>
                        <StatusBadge value={detection.review_status} />
                      </div>
                    </Link>
                  ))
                )}
              </div>
            </div>
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-400">Versions</h3>
              <ul className="mt-1.5 space-y-1">
                {(detail.data?.versions ?? []).map((version: any) => (
                  <li key={version.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-[10px]">
                    <span className="font-medium text-slate-700">v{version.version} · {version.original_name}</span>
                    <span className="text-slate-400">{formatBytes(version.size_bytes)} · {formatDate(version.created_at)}</span>
                  </li>
                ))}
              </ul>
            </div>
            <InfoNote tone="slate" icon={<CheckCircle2 className="h-3.5 w-3.5" aria-hidden />}>
              Perceptual hashes are similarity tools, not evidence of ownership. Keep creation records and assignments outside this hash.
            </InfoNote>
          </div>
        </div>
      )}
    </Modal>
  );
}
