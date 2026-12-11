import React, { useState } from "react";
import { Check, ListChecks, LoaderCircle, PencilLine, Search, X } from "lucide-react";
import type { ChatToolCall } from "../../../lib/ai-chat";
import { ChatMarkdown } from "./ChatMarkdown";

const STATUS: Record<string, { text: string; className: string }> = {
  pending: { text: "Waiting for you", className: "bg-amber-500/10 text-amber-700 dark:text-amber-300" },
  applied: { text: "Applied", className: "admin-pill-ok" },
  rejected: { text: "Rejected", className: "admin-pill-muted" },
  expired: { text: "Not applied", className: "admin-pill-muted" },
  failed: { text: "Failed", className: "bg-red-500/10 text-red-700 dark:text-red-300" },
};

const IMG = "max-w-full rounded-lg bg-gray-950/5 object-contain ring-1 ring-gray-950/10 dark:bg-white/5 dark:ring-white/10";

/** One tool call under a reply (run by the server): a status chip for a read, a card with Apply / Reject for a write. */
export function ToolCallCard(p: {
  call: ChatToolCall;
  label: string;
  /** The owner's answer is being sent. */
  deciding: boolean;
  /** `choice` = the picked image on a card with several. */
  onApply: (choice?: number) => void;
  onReject: () => void;
}) {
  const { call, label } = p;
  const [filter, setFilter] = useState(""); // pick cards: the search box (before any early return - hook rules)
  if (call.kind === "read") {
    const failed = call.status === "failed" || call.status === "expired";
    return (
      <span
        title={failed && call.result ? call.result : undefined}
        className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ring-1 ${failed ? "text-red-700 ring-red-500/20 dark:text-red-300" : "text-gray-600 ring-gray-950/10 dark:text-gray-300 dark:ring-white/10"}`}
      >
        {call.status === "pending" ? <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin" /> : failed ? <X className="h-3.5 w-3.5 shrink-0" /> : <Check className="h-3.5 w-3.5 shrink-0 text-sky-600" />}
        <span className="truncate">{label}{failed && call.result ? ` - ${call.result}` : ""}</span>
      </span>
    );
  }
  const open = call.status === "pending";
  const status = STATUS[call.status] ?? STATUS.failed;
  // Waiting: the server's card (what Apply changes). Answered: the save's result.
  const body = open ? call.card : call.result;
  const images = call.cardImages ?? [];
  const options = call.cardOptions ?? [];
  const shown = filter ? options.filter((o) => o.label.toLowerCase().includes(filter.trim().toLowerCase())) : options;
  return (
    <div className={`max-w-2xl overflow-hidden rounded-xl ring-1 ${open ? "ring-amber-500/40" : "ring-gray-950/10 dark:ring-white/10"}`}>
      <div className="flex items-center gap-2 border-b border-gray-950/5 bg-gray-950/2 px-4 py-2.5 dark:border-white/10 dark:bg-white/3">
        {options.length ? <ListChecks className="h-4 w-4 shrink-0 text-gray-500" /> : <PencilLine className="h-4 w-4 shrink-0 text-gray-500" />}
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-gray-950 dark:text-white">{label}</p>
        <span className={`admin-pill shrink-0 ${status.className}`}>{status.text}</span>
      </div>
      <div className="space-y-3 px-4 py-3">
        {open && options.length > 0 && (
          // A pick card: click the record to use; the server checks it is still in the list.
          <div className="space-y-2">
            {options.length > 8 && (
              <label className="relative block">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`Search ${options.length} items`} className="admin-input w-full pl-8" />
              </label>
            )}
            <ul className="max-h-72 divide-y divide-gray-950/5 overflow-y-auto rounded-lg ring-1 ring-gray-950/10 scrollbar-thin dark:divide-white/10 dark:ring-white/10">
              {shown.map((o) => (
                <li key={o.value}>
                  <button
                    type="button"
                    onClick={() => p.onApply(o.value)}
                    disabled={p.deciding}
                    className="block w-full px-3 py-2 text-left text-sm text-gray-800 hover:bg-sky-500/5 hover:text-sky-700 disabled:opacity-50 dark:text-gray-200 dark:hover:text-sky-300"
                  >
                    {o.label}
                  </button>
                </li>
              ))}
              {shown.length === 0 && <li className="px-3 py-2 text-sm text-gray-500">No match.</li>}
            </ul>
          </div>
        )}
        {open && images.length === 1 && (
          // The picture Apply would set, so the owner sees it before saying yes. External link: no referrer.
          <a href={images[0]} target="_blank" rel="noopener noreferrer" className="block w-fit">
            <img src={images[0]} alt="Image to apply" referrerPolicy="no-referrer" loading="lazy" className={`max-h-64 ${IMG}`} />
          </a>
        )}
        {open && images.length > 1 && (
          // Several candidates: the owner picks one - "Use this" applies with that image.
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {images.map((src, i) => (
              <figure key={src} className="flex flex-col gap-2">
                <a href={src} target="_blank" rel="noopener noreferrer" className="relative block">
                  <img src={src} alt={`Image ${i + 1}`} referrerPolicy="no-referrer" loading="lazy" className={`aspect-square w-full ${IMG}`} />
                  <span className="absolute top-1.5 left-1.5 rounded-md bg-gray-950/70 px-1.5 text-xs font-semibold text-white">{i + 1}</span>
                </a>
                <button type="button" onClick={() => p.onApply(i)} disabled={p.deciding} className="admin-btn admin-btn-secondary w-full justify-center">
                  <Check className="h-4 w-4" /> Use this
                </button>
              </figure>
            ))}
          </div>
        )}
        {body && (
          <div className={`text-sm wrap-anywhere ${open ? "" : "whitespace-pre-wrap"} ${call.status === "failed" ? "text-red-600 dark:text-red-400" : "text-gray-700 dark:text-gray-300"}`}>
            {/* A waiting card is markdown (e.g. an invoice draft's item table); a saved result stays plain text. */}
            {open ? <ChatMarkdown text={body} /> : call.result}
          </div>
        )}
        {open && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" onClick={p.onReject} disabled={p.deciding} className="admin-btn admin-btn-secondary">
              {options.length ? "Cancel" : "Reject"}
            </button>
            {images.length > 1 || options.length > 0 ? (
              p.deciding && <LoaderCircle className="h-4 w-4 animate-spin text-gray-500" />
            ) : (
              <button type="button" onClick={() => p.onApply()} disabled={p.deciding} className="admin-btn admin-btn-primary">
                {p.deciding ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Apply
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
