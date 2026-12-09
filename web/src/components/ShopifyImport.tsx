import React, { useEffect, useRef, useState } from "react";
import { Button, Field, InfoNote, Input, Modal } from "./ui";
import { ApiError, api, upload } from "../lib/api";
import { useToast } from "../lib/toast";

interface Job {
  id: string;
  status: "running" | "completed" | "failed";
  total: number;
  processed: number;
  imported: number;
  skippedExisting: number;
  failed: number;
  errors: string[];
  message: string;
}

export function ShopifyImportModal({
  open,
  onClose,
  brands,
  defaultBrandId,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  brands: { id: string; brand_name: string }[];
  defaultBrandId?: string;
  onImported: () => void;
}) {
  const { toast } = useToast();
  const [brandId, setBrandId] = useState(defaultBrandId ?? "");
  const [storeUrl, setStoreUrl] = useState("https://babyboofashion.com");
  const [mode, setMode] = useState<"collection" | "csv">("collection");
  const [collectionUrl, setCollectionUrl] = useState("https://www.babyboofashion.com/collections/best-sellers");
  const [file, setFile] = useState<File | null>(null);
  const [starting, setStarting] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (!brandId && brands.length > 0) setBrandId(defaultBrandId || brands[0].id);
  }, [brands, brandId, defaultBrandId]);

  useEffect(() => {
    if (!job || job.status !== "running") return;
    timer.current = window.setInterval(async () => {
      try {
        const data = await api<{ job: Job }>(`/assets/import/${job.id}`);
        setJob(data.job);
        if (data.job.status !== "running") {
          if (timer.current) window.clearInterval(timer.current);
          onImported();
        }
      } catch {
        /* keep polling; a transient error should not lose the job */
      }
    }, 1500);
    return () => {
      if (timer.current) window.clearInterval(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.id, job?.status]);

  const running = job?.status === "running";
  const percent = job && job.total > 0 ? Math.round((job.processed / job.total) * 100) : 0;

  const start = async (event: React.FormEvent) => {
    event.preventDefault();
    if (mode === "csv" && !file) {
      toast("Choose the Shopify product export (.csv).", "error");
      return;
    }
    setStarting(true);
    try {
      let response: { job: Job };
      if (mode === "collection") {
        response = await api<{ job: Job }>("/assets/import/collection", {
          method: "POST",
          body: { brandId, collectionUrl },
        });
      } else {
        const data = new FormData();
        data.append("file", file!);
        data.append("brandId", brandId);
        data.append("storeUrl", storeUrl);
        response = await upload<{ job: Job }>("/assets/import/shopify", data);
      }
      setJob(response.job);
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not start the import.", "error");
    } finally {
      setStarting(false);
    }
  };

  const close = () => {
    if (running) return;
    setJob(null);
    setFile(null);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Import products from Shopify"
      description="Adds every product image from a public Shopify collection (or a product export) to the asset library as protected assets."
      footer={
        job ? (
          <Button onClick={close} disabled={running}>{running ? "Importing…" : "Done"}</Button>
        ) : (
          <>
            <Button tone="secondary" onClick={close}>Cancel</Button>
            <Button type="submit" form="shopify-import" loading={starting}>Start import</Button>
          </>
        )
      }
    >
      {job ? (
        <div className="space-y-4">
          <div>
            <div className="mb-1 flex justify-between text-[11px]">
              <span className="font-semibold text-ink-900">{running ? "Importing images…" : job.status === "completed" ? "Import finished" : "Import failed"}</span>
              <span className="tabular-nums text-slate-500">{job.processed} / {job.total}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-brand-500 transition-all" style={{ width: `${percent}%` }} />
            </div>
          </div>
          <dl className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-lg bg-slate-50 p-3"><dd className="text-lg font-semibold text-ink-900">{job.imported}</dd><dt className="text-[10px] text-slate-500">Imported</dt></div>
            <div className="rounded-lg bg-slate-50 p-3"><dd className="text-lg font-semibold text-ink-900">{job.skippedExisting}</dd><dt className="text-[10px] text-slate-500">Already in library</dt></div>
            <div className="rounded-lg bg-slate-50 p-3"><dd className="text-lg font-semibold text-ink-900">{job.failed}</dd><dt className="text-[10px] text-slate-500">Failed</dt></div>
          </dl>
          <p className="text-xs text-slate-600">{job.message}</p>
          {job.errors.length > 0 && (
            <details className="rounded-lg border border-slate-200 p-3 text-[11px] text-slate-600">
              <summary className="cursor-pointer font-semibold">Show {job.errors.length} error{job.errors.length === 1 ? "" : "s"}</summary>
              <ul className="mt-2 list-disc space-y-1 pl-4">{job.errors.map((message, index) => <li key={index}>{message}</li>)}</ul>
            </details>
          )}
        </div>
      ) : (
        <form id="shopify-import" onSubmit={start} className="space-y-4">
          <div className="flex gap-2 text-xs">
            <Button type="button" tone={mode === "collection" ? "primary" : "secondary"} onClick={() => setMode("collection")}>Collection URL</Button>
            <Button type="button" tone={mode === "csv" ? "primary" : "secondary"} onClick={() => setMode("csv")}>Shopify export (.csv)</Button>
          </div>
          {mode === "csv" && (
            <InfoNote tone="teal" title="How to get the file">
              In Shopify admin open <strong>Products → Export</strong>, choose <strong>All products</strong> and <strong>CSV for Excel, Numbers, or other spreadsheet programs</strong>, then upload the file here. Re-importing later only adds new images.
            </InfoNote>
          )}
          <Field label="Brand" htmlFor="shopify-brand">
            <select id="shopify-brand" required className="field" value={brandId} onChange={(event) => setBrandId(event.target.value)}>
              <option value="">Select brand…</option>
              {brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.brand_name}</option>)}
            </select>
          </Field>
          {mode === "collection" ? (
            <Field label="Collection address" htmlFor="shopify-collection" hint="Every product image in this public collection becomes a protected asset. Re-importing only adds new images.">
              <Input id="shopify-collection" type="url" required value={collectionUrl} onChange={(event) => setCollectionUrl(event.target.value)} placeholder="https://www.babyboofashion.com/collections/best-sellers" />
            </Field>
          ) : (
            <>
              <Field label="Store website" htmlFor="shopify-store" hint="Used to record each product's page address (store/products/handle).">
                <Input id="shopify-store" type="url" required value={storeUrl} onChange={(event) => setStoreUrl(event.target.value)} placeholder="https://babyboofashion.com" />
              </Field>
              <Field label="Shopify export (.csv)" htmlFor="shopify-file" hint="Up to 25 MB and 1,000 images per import.">
                <input id="shopify-file" type="file" required accept=".csv,text/csv" className="field py-2 text-xs" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
              </Field>
            </>
          )}
        </form>
      )}
    </Modal>
  );
}
