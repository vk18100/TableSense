import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import type { UserRole } from "../../types";
import Button from "../ui/Button";
import ConfirmDialog from "../common/ConfirmDialog";

interface Member {
  id: number;
  username: string;
  owner: boolean;
  role: UserRole;
  can_remove: boolean;
}

interface Team {
  email_enabled: boolean;
  members: Member[];
  invitations: { id: string; email: string; role: UserRole }[];
}

const input = "mt-1.5 block !min-h-[44px] !w-full !rounded-lg !border !border-neutral-200 !bg-white !px-3 !py-2 !font-normal !text-heading";
const row = "flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-neutral-100 py-3 text-sm";

export default function TeamAccess({ onChange, refreshing }: { onChange: () => Promise<void>; refreshing: boolean }) {
  const { user, authEnabled } = useAuth();
  const [team, setTeam] = useState<Team>();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<UserRole>("waiter");
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState<Member>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [legacyCode, setLegacyCode] = useState("");

  useEffect(() => {
    if (!authEnabled || refreshing) return;
    const controller = new AbortController();
    api<Team>("/api/team", { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setTeam(data); })
      .catch(() => { if (!controller.signal.aborted) setError("Unable to load members. Try Refresh."); });
    return () => controller.abort();
  }, [authEnabled, refreshing]);

  if (!authEnabled) return null;

  async function change(path: string, message: string, body?: { email: string; role: UserRole }) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api<{ invite_code?: string }>(path, {
        method: body || path === "/api/invitations" ? "POST" : "DELETE", body,
      });
      setLegacyCode(result.invite_code || "");
      if (body) setEmail("");
      setNotice(message);
      await onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Please try again.");
    } finally {
      setRemove(undefined);
      setBusy(false);
    }
  }

  function invite(event: FormEvent) {
    event.preventDefault();
    void change("/api/team/invitations", "Invitation queued. The code expires in 24 hours.", { email: email.trim(), role });
  }

  return (
    <section id="access" className="scroll-mt-28 rounded-card border border-neutral-200 bg-white p-4 sm:p-5">
      <h2 className="m-0 text-lg font-semibold">Team access</h2>
      <p className="mb-4 mt-1 text-sm text-muted">
        {user?.is_owner ? "Managers can run the floor and manage waiters. Only you can invite managers."
          : "Invite waiters to see their assigned tables and service alerts."}
      </p>
      {team?.email_enabled && (
        <form className="mb-4 flex flex-wrap items-end gap-3 text-sm font-medium" onSubmit={invite}>
          <label className="min-w-0 flex-[1_1_230px]">Staff email
            <input className={input} type="email" placeholder="name@example.com" required value={email}
              maxLength={64} autoComplete="off" onChange={e => setEmail(e.target.value)} />
          </label>
          <label className="flex-[1_1_130px] sm:max-w-[170px]">Role
            <select aria-label="Role" className={input} value={role} disabled={!user?.is_owner} onChange={e => setRole(e.target.value as UserRole)}>
              <option value="waiter">Waiter</option>
              {user?.is_owner && <option value="manager">Manager</option>}
            </select>
          </label>
          <Button type="submit" disabled={busy}>Send invitation</Button>
        </form>
      )}
      {team && !team.email_enabled && (user?.restaurant_id === 1 ? (
        <div className="mb-3 space-y-3 text-sm">
          <p>Email delivery is off. Share a single-use waiter code privately with one person.</p>
          <Button type="button" disabled={busy} onClick={() => void change("/api/invitations", "Code valid for 24 hours.")}>
            Generate waiter code
          </Button>
          {legacyCode && <div><code className="select-all break-all">{legacyCode}</code>
            <button className="ml-2 font-semibold text-brand-700" onClick={() => setLegacyCode("")}>Hide</button>
          </div>}
        </div>
      ) : <p>Email delivery must be configured before you can invite staff.</p>)}
      {notice && <p role="status" className="mb-3 rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {team?.invitations.map(i => (
        <div className={row} key={i.id}>
          <span className="min-w-0 break-all">{i.email}</span>
          <div className="flex items-center gap-3">
            <span className="rounded-full bg-amber-50 px-3 py-1 text-xs text-amber-800">Pending · {i.role}</span>
            <button disabled={busy} className="text-sm font-medium text-red-700"
              onClick={() => void change(`/api/team/invitations/${i.id}`, "Invitation cancelled.")}>Cancel invite</button>
          </div>
        </div>
      ))}
      {team?.members.map(member => (
        <div className={row} key={member.id}>
          <span className="min-w-0 break-all font-medium">{member.username}{member.username === user?.username && " (you)"}</span>
          <div className="flex items-center gap-3">
            <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs capitalize">{member.owner ? "Owner" : member.role}</span>
            {member.can_remove && <button className="text-sm font-medium text-red-700" disabled={busy}
              onClick={() => setRemove(member)}>Remove</button>}
          </div>
        </div>
      ))}
      <ConfirmDialog open={!!remove} title="Remove team member?" variant="danger" confirmText="Remove access"
        message={`${remove?.username} will be signed out and their active tables will be unassigned.`}
        onCancel={() => setRemove(undefined)}
        onConfirm={() => remove && change(`/api/team/members/${remove.id}`, "Team access removed.")} />
    </section>
  );
}
