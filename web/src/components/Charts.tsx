import React, { useId } from "react";
import { titleCase } from "../lib/format";

export function DetectionTrend({
  data,
  height = 210,
}: {
  data: { day: string; detections: number; confirmed: number }[];
  height?: number;
}) {
  const gradientId = useId().replace(/:/g, "");
  const width = 760;
  const padding = { top: 18, right: 18, bottom: 28, left: 34 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  const max = Math.max(1, ...data.map((point) => Math.max(point.detections, point.confirmed)));
  const points = data.length > 0 ? data : [{ day: "", detections: 0, confirmed: 0 }];
  const x = (index: number) => padding.left + (points.length === 1 ? chartWidth / 2 : (index / (points.length - 1)) * chartWidth);
  const y = (value: number) => padding.top + chartHeight - (value / max) * chartHeight;

  const line = (key: "detections" | "confirmed") =>
    points.map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)},${y(point[key]).toFixed(1)}`).join(" ");
  const area = `${line("detections")} L${x(points.length - 1).toFixed(1)},${padding.top + chartHeight} L${x(0).toFixed(1)},${padding.top + chartHeight} Z`;

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Candidate detections over time" className="h-auto w-full">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#17a9aa" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#17a9aa" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
          const lineY = padding.top + chartHeight * fraction;
          return (
            <g key={fraction}>
              <line x1={padding.left} x2={width - padding.right} y1={lineY} y2={lineY} stroke="#eef2f4" strokeWidth="1" />
              <text x={padding.left - 8} y={lineY + 3} textAnchor="end" fontSize="9" fill="#94a3b8">
                {Math.round(max * (1 - fraction))}
              </text>
            </g>
          );
        })}
        {data.length > 0 && (
          <>
            <path d={area} fill={`url(#${gradientId})`} />
            <path d={line("detections")} fill="none" stroke="#0d888b" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
            <path d={line("confirmed")} fill="none" stroke="#d97706" strokeWidth="1.8" strokeDasharray="5 4" strokeLinejoin="round" strokeLinecap="round" />
            {points.length > 0 && points.length < 40 &&
              points.map((point, index) => (
                <circle key={point.day} cx={x(index)} cy={y(point.detections)} r="2.6" fill="#0d888b">
                  <title>{`${point.day}: ${point.detections} candidate matches, ${point.confirmed} confirmed`}</title>
                </circle>
              ))}
            {[0, Math.floor(points.length / 2), points.length - 1].map((index) => {
              const day = points[index]?.day;
              if (!day) return null;
              return (
                <text key={index} x={x(index)} y={height - 8} textAnchor={index === 0 ? "start" : index === points.length - 1 ? "end" : "middle"} fontSize="9" fill="#94a3b8">
                  {day.slice(5)}
                </text>
              );
            })}
          </>
        )}
        {data.length === 0 && (
          <text x={width / 2} y={height / 2} textAnchor="middle" fontSize="11" fill="#94a3b8">
            No detections in this period
          </text>
        )}
      </svg>
      <div className="mt-2 flex items-center gap-5 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-brand-600" aria-hidden /> Candidate matches
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 border-t-2 border-dashed border-amber-600" aria-hidden /> Confirmed for investigation
        </span>
      </div>
    </div>
  );
}

export function Bars({
  data,
  valueKey = "count",
  labelKey = "label",
  emptyLabel = "No data",
}: {
  data: Record<string, string | number>[];
  valueKey?: string;
  labelKey?: string;
  emptyLabel?: string;
}) {
  const max = Math.max(1, ...data.map((row) => Number(row[valueKey]) || 0));
  if (data.length === 0) return <p className="py-6 text-center text-xs text-slate-400">{emptyLabel}</p>;
  return (
    <ul className="space-y-2.5">
      {data.map((row) => {
        const value = Number(row[valueKey]) || 0;
        return (
          <li key={String(row[labelKey])}>
            <div className="mb-1 flex items-center justify-between gap-3 text-xs">
              <span className="min-w-0 truncate text-slate-600">{titleCase(String(row[labelKey]))}</span>
              <span className="font-semibold tabular-nums text-ink-900">{value}</span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-brand-500/80" style={{ width: `${Math.max(3, (value / max) * 100)}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const DONUT_COLOURS = ["#0d888b", "#3ac7c6", "#f59e0b", "#64748b", "#8b5cf6", "#ef4444"];

export function Donut({
  data,
  labelKey = "label",
  valueKey = "count",
}: {
  data: Record<string, string | number>[];
  labelKey?: string;
  valueKey?: string;
}) {
  const total = data.reduce((sum, row) => sum + (Number(row[valueKey]) || 0), 0);
  if (total === 0) return <p className="py-6 text-center text-xs text-slate-400">No data yet</p>;
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return (
    <div className="flex flex-wrap items-center gap-5">
      <svg viewBox="0 0 140 140" className="h-32 w-32 -rotate-90" role="img" aria-label="Distribution">
        <circle cx="70" cy="70" r={radius} fill="none" stroke="#f1f5f9" strokeWidth="18" />
        {data.map((row, index) => {
          const value = Number(row[valueKey]) || 0;
          const length = (value / total) * circumference;
          const dash = `${length} ${circumference - length}`;
          const element = (
            <circle
              key={String(row[labelKey])}
              cx="70"
              cy="70"
              r={radius}
              fill="none"
              stroke={DONUT_COLOURS[index % DONUT_COLOURS.length]}
              strokeWidth="18"
              strokeDasharray={dash}
              strokeDashoffset={-offset}
              strokeLinecap="butt"
            />
          );
          offset += length;
          return element;
        })}
      </svg>
      <ul className="min-w-0 flex-1 space-y-2">
        {data.map((row, index) => (
          <li key={String(row[labelKey])} className="flex items-center justify-between gap-3 text-xs">
            <span className="flex min-w-0 items-center gap-2 text-slate-600">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: DONUT_COLOURS[index % DONUT_COLOURS.length] }}
                aria-hidden
              />
              <span className="truncate">{titleCase(String(row[labelKey]))}</span>
            </span>
            <span className="font-semibold tabular-nums text-ink-900">{Number(row[valueKey])}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
