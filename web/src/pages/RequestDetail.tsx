import React, { useState } from "react";
import { MatchScore } from "../components/MatchScore";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ExternalLink, FileSearch, Mail, ScanSearch, TriangleAlert } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Definition,
  InfoNote,
  LoadingBlock,
  MockBadge,
  PageHeader,
  StatusBadge,
} from "../components/ui";
import { useApiQuery } from "../lib/useApiQuery";
import { useSession } from "../lib/session";
import { useToast } from "../lib/toast";
import { ApiError, api, fileUrl } from "../lib/api";
import { formatDateTime, formatSafeHref, label } from "../lib/format";

interface RequestsConfig {
  emailConfigured: boolean;
  recipient: string;
  setupHint: string;
}

export default function RequestDetail() {
  const { id } = useParams();
  const { can } = useSession();
  const { toast } = useToast();
  const detail = useApiQuery<any>(id ? `/requests/${id}` : null);
  const config = useApiQuery<RequestsConfig>("/requests/config");
  const [resending, setResending] = useState(false);
  const [submittingForm, setSubmittingForm] = useState(false);

  if (detail.loading && !detail.data) return <LoadingBlock label="Loading request…" />;
  if (detail.error) return <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{detail.error}</div>;
  const request = detail.data?.request;
  if (!request) return null;
  const evidence: any[] = detail.data?.evidence ?? [];
  const foundHref = formatSafeHref(request.found_url);
  const imageHref = formatSafeHref(request.image_url);
  const canSend = can("requests.prepare");

  const submitForm = async () => {
    setSubmittingForm(true);
    try {
      const result = await api<{ submitted: boolean; error: string | null }>(`/requests/${id}/submit-form`, { method: "POST" });
      if (result.submitted) toast("Takedown form submitted.");
      else toast(result.error ?? "The form was not submitted.", "error");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not submit the form.", "error");
    } finally {
      setSubmittingForm(false);
      void detail.refresh();
    }
  };

  const resend = async () => {
    setResending(true);
    try {
      const result = await api<{ request: any; sent: boolean; error: string | null }>(`/requests/${id}/resend`, { method: "POST" });
      if (result.sent) {
        toast("Takedown request sent to your mailbox.");
      } else {
        toast(
          `The email was not sent: ${result.error ?? "unknown error"}. Fix the email settings, then try again.`,
          "error",
        );
      }
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not resend the request.", "error");
    } finally {
      setResending(false);
      void detail.refresh();
      void config.refresh();
    }
  };

  return (
    <div className="space-y-6">
      <Link to="/requests" className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-ink-900">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Takedown requests
      </Link>

      <PageHeader
        eyebrow="Takedown request"
        title={request.asset_title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>{request.brand_name}</span>
            <span className="text-slate-300">·</span>
            <span>{request.domain}</span>
            {request.is_mock ? <MockBadge /> : null}
            <StatusBadge value={request.status} />
          </span>
        }
        actions={
          <>
            {request.match_id && (
              <Link to={`/detections/${request.match_id}`}>
                <Button tone="secondary"><ScanSearch className="h-4 w-4" aria-hidden /> View detection</Button>
              </Link>
            )}
            {canSend && (
              <Button tone="secondary" loading={submittingForm} onClick={submitForm}>
                {request.form_status === "submitted" ? "Submit form again" : "Submit form"}
              </Button>
            )}
            {canSend && (
              <Button loading={resending} onClick={resend}>
                <Mail className="h-4 w-4" aria-hidden /> {request.status === "emailed" ? "Send email again" : "Send email"}
              </Button>
            )}
          </>
        }
      />

      {request.status === "email_failed" && (
        <InfoNote tone="red" title="The email was not sent" icon={<TriangleAlert className="h-3.5 w-3.5" aria-hidden />}>
          The request is saved. {request.email_error ?? "No error detail was recorded."}
          {config.data && !config.data.emailConfigured ? ` ${config.data.setupHint}` : ""} Set SMTP_USER and SMTP_PASS in the server .env file if they are
          missing, then press Send email.
        </InfoNote>
      )}
      {request.status === "pending" && (
        <InfoNote tone="amber" title="Waiting to be emailed" icon={<Mail className="h-3.5 w-3.5" aria-hidden />}>
          This request has been created but not emailed yet. Use Send email to send it now.
        </InfoNote>
      )}
      {config.data && !config.data.emailConfigured && request.status !== "email_failed" && (
        <InfoNote tone="amber" title="Email is not set up" icon={<TriangleAlert className="h-3.5 w-3.5" aria-hidden />}>
          {config.data.setupHint}
        </InfoNote>
      )}

      <div className="grid gap-4 xl:grid-cols-[1.55fr_1fr]">
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <CardHeader title="Original and found content" description="The protected asset on the left, the content found at the source on the right." />
            <div className="grid gap-0 sm:grid-cols-2">
              <div className="border-b border-slate-100 p-3 sm:border-b-0 sm:border-r">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-slate-400">Protected asset</p>
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-sand-100">
                  {fileUrl(request.asset_thumb_key) ? (
                    <img src={fileUrl(request.asset_thumb_key) ?? ""} alt={`Original ${request.asset_title}`} className="max-h-[420px] w-full object-contain" />
                  ) : (
                    <div className="flex aspect-[4/5] items-center justify-center text-slate-400"><FileSearch className="h-8 w-8" aria-hidden /></div>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {request.asset_type && <Badge tone="slate">{label(request.asset_type)}</Badge>}
                </div>
              </div>
              <div className="p-3">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-slate-400">Found content</p>
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-sand-100">
                  {fileUrl(request.image_object_key) ? (
                    <img src={fileUrl(request.image_object_key) ?? ""} alt="Found content" className="max-h-[420px] w-full object-contain" />
                  ) : (
                    <div className="flex aspect-[4/5] items-center justify-center text-slate-400"><FileSearch className="h-8 w-8" aria-hidden /></div>
                  )}
                </div>
                <p className="mt-2 truncate text-[10px] text-slate-400" title={request.image_url ?? ""}>{request.image_url ?? "No image URL recorded"}</p>
              </div>
            </div>
            <div className="border-t border-slate-100 px-4 py-3">
              <p className="text-xs font-semibold text-ink-900">{request.page_title ?? "Untitled page"}</p>
              {foundHref ? (
                <a href={foundHref} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex items-center gap-1 break-all text-[10px] text-brand-700 hover:underline">
                  {request.found_url} <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
                </a>
              ) : (
                <p className="mt-0.5 break-all text-[10px] text-slate-400">{request.found_url}</p>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="Evidence" description="Metadata recorded when the content was captured." />
            {evidence.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-slate-400">No evidence capture is recorded for this request.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {evidence.map((item) => (
                  <li key={item.id} className="space-y-1 px-5 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-ink-900">{label(item.capture_method)}</p>
                      <span className="text-[10px] text-slate-400">{formatDateTime(item.captured_at)}</span>
                    </div>
                    {item.checksum_sha256 && <p className="break-all font-mono text-[10px] text-slate-500">SHA-256 {item.checksum_sha256}</p>}
                    {item.limitations && <p className="text-[10px] leading-relaxed text-slate-500">{item.limitations}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Request details" />
            <div className="space-y-3 p-5">
              <Definition term="Status"><StatusBadge value={request.status} /></Definition>
              <Definition term="Similarity score">{Math.round(request.score)}%</Definition>
              <Definition term="Source">{request.source === "auto" ? <>Automatic (<MatchScore /> match and not social media)</> : "Reviewer decision"}</Definition>
              <Definition term="Emailed to">{request.recipient_email ?? config.data?.recipient ?? "—"}</Definition>
              <Definition term="Emailed at">{request.emailed_at ? formatDateTime(request.emailed_at) : "Not sent yet"}</Definition>
              <Definition term="Takedown form">
                {request.form_status === "submitted"
                  ? `Submitted ${request.form_submitted_at ? formatDateTime(request.form_submitted_at) : ""}`
                  : request.form_status
                    ? <span className="text-red-700">{request.form_status === "failed" ? "Failed" : "Not submitted"}: {request.form_error}</span>
                    : "Submitting…"}
              </Definition>
              <Definition term="Created">{formatDateTime(request.created_at)}</Definition>
              <Definition term="Domain">{request.domain}</Definition>
              {request.email_error && <Definition term="Email error"><span className="text-red-700">{request.email_error}</span></Definition>}
            </div>
          </Card>

          <Card className="p-5">
            <h3 className="flex items-center gap-2 text-xs font-semibold text-ink-900"><Mail className="h-4 w-4 text-brand-700" aria-hidden /> What this does</h3>
            <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
              The request is emailed to the owner's private mailbox and submitted to the takedown Google Form. Neither is proof that
              the content will be removed.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
