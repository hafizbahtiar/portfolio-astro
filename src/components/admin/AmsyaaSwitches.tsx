import { useEffect, useState } from "react";
import { adminTime, confirmDialog, showToast } from "../../lib/admin-ui";
import { amsyaaSystemService, type SystemSetting } from "../../lib/amsyaa-system";
import { authService, can } from "../../lib/auth";

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Please try again.");

/** /admin/amsyaa: one card per notice / pause switch in the AMSYAA app. Turning one on or off asks first. */
export function AmsyaaSwitches() {
  const [settings, setSettings] = useState<SystemSetting[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [state, setState] = useState<"loading" | "ready" | string>("loading");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    void (async () => {
      if (!can(await authService.me(), "roles.assign")) {
        window.location.replace("/admin");
        return;
      }
      try {
        setSettings(await amsyaaSystemService.list());
        setState("ready");
      } catch (e) {
        setState(errorText(e));
      }
    })();
  }, []);

  const save = async (s: SystemSetting, enabled: boolean) => {
    const message = (drafts[s.slug] ?? s.message).trim();
    if (enabled !== s.enabled) {
      const pause = s.effect === "pause";
      const ok = await confirmDialog({
        title: `Turn ${enabled ? "on" : "off"} "${s.name}"?`,
        message: enabled
          ? pause ? "Nobody at AMSYAA can use the system until you turn this off. Their data stays." : "AMSYAA's founder and finance see this message on every page."
          : pause ? "Users can get back in, unless another pause is on." : "The banner goes away.",
        confirmText: enabled ? "Turn on" : "Turn off",
        cancelText: "Cancel",
        variant: enabled && pause ? "danger" : "primary",
      });
      if (!ok) return;
    }
    setBusy(s.slug);
    try {
      const next = await amsyaaSystemService.change({ slug: s.slug, enabled, ...(message !== s.message ? { message } : {}) });
      if (next) setSettings((prev) => prev.map((x) => (x.slug === next.slug ? next : x)));
      setDrafts(({ [s.slug]: _saved, ...rest }) => rest);
      showToast({ type: "success", title: enabled === s.enabled ? "Message saved" : `${s.name}: ${enabled ? "on" : "off"}` });
    } catch (e) {
      showToast({ type: "error", title: "Couldn't change AMSYAA", message: errorText(e) });
    } finally {
      setBusy("");
    }
  };

  if (state === "loading") return <p className="admin-help" role="status">Loading AMSYAA&hellip;</p>;
  if (state !== "ready") return <p className="admin-card" role="alert">{state}</p>;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {settings.map((s) => {
        const message = drafts[s.slug] ?? s.message;
        const invalid = !message.trim();
        return (
          <section key={s.slug} className="admin-card space-y-4">
            <div className="space-y-1">
              <h3 className="admin-card-title">{s.name}</h3>
              <p className="admin-help">
                <strong>{s.enabled ? "On" : "Off"}</strong> · {s.effect === "pause" ? "Nobody can use the system" : "Banner for founder and finance"} · changed {adminTime(s.updatedAt)}
              </p>
            </div>
            <div className="space-y-2">
              <label className="admin-label" htmlFor={`message-${s.slug}`}>Message</label>
              <textarea id={`message-${s.slug}`} className="admin-input" rows={3} maxLength={300} value={message}
                onChange={(e) => setDrafts((d) => ({ ...d, [s.slug]: e.target.value }))} />
              {s.effect === "pause" && <p className="admin-help">Every staff member reads this. Don&apos;t mention invoices or money.</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={`admin-btn ${s.enabled ? "admin-btn-secondary" : "admin-btn-primary"}`}
                disabled={busy !== "" || invalid} onClick={() => void save(s, !s.enabled)}>
                {s.enabled ? "Turn off" : "Turn on"}
              </button>
              {message.trim() !== s.message && (
                <button type="button" className="admin-btn admin-btn-secondary" disabled={busy !== "" || invalid} onClick={() => void save(s, s.enabled)}>
                  Save message only
                </button>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
