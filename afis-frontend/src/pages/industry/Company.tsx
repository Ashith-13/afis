import { useCallback, useEffect, useState } from "react";
import { Building2, UserPlus, Pencil, XCircle } from "lucide-react";
import { toast } from "sonner";
import { GlassCard } from "@/components/shared/GlassCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import API from "@/api/axiosConfig";

interface CompanyInfo {
  id: string;
  name: string;
  customerId: string;
  businessRegistrationNumber?: string;
  taxIdentifier?: string;
  verificationStatus: "unverified" | "pending" | "verified" | "rejected";
  rejectionReason?: string;
  kind?: string;
}
interface Membership {
  role: "owner" | "admin" | "member";
  canEditCompany: boolean;
  canInviteMembers: boolean;
  canInviteAdmins: boolean;
  canChangeRoles: boolean;
}
interface Member { _id: string; name: string; email: string; companyRole: Membership["role"]; isEmailVerified: boolean; lastLoginAt?: string }
interface Invitation { _id: string; email: string; role: string; expiresAt: string }

const VERIFICATION_STYLE: Record<CompanyInfo["verificationStatus"], string> = {
  verified: "bg-success/20 text-success",
  pending: "bg-warning/20 text-warning",
  rejected: "bg-destructive/20 text-destructive",
  unverified: "bg-muted text-muted-foreground",
};

const errMessage = (e: unknown): string =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message || "Please try again";

const fmt = (d?: string) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

export default function CompanyAccount() {
  const me = JSON.parse(localStorage.getItem("afis_user") || "null");
  const myId = String(me?.id || me?._id || "");
  const [company, setCompany] = useState<CompanyInfo | null>(null);
  const [membership, setMembership] = useState<Membership | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
  const [lastDelivery, setLastDelivery] = useState<string | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editBrn, setEditBrn] = useState("");
  const [editTax, setEditTax] = useState("");

  const load = useCallback(async () => {
    try {
      const [{ data: c }, { data: m }] = await Promise.all([API.get("/company"), API.get("/company/members")]);
      setCompany(c.data.company);
      setMembership(c.data.membership);
      setMembers(m.data.members);
      if (c.data.membership.canInviteMembers) {
        const { data: i } = await API.get("/company/invitations");
        setInvitations(i.data.invitations);
      }
      setError(null);
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const run = async (fn: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(success);
      await load();
    } catch (e) {
      toast.error("Action failed", { description: errMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const sendInvite = () => run(async () => {
    const { data } = await API.post("/company/invitations", { email: inviteEmail.trim(), role: inviteRole });
    setLastDelivery(data.data.emailDelivery.delivered ? null : data.data.emailDelivery.note);
    setInviteEmail("");
  }, "Invitation created");

  const openEdit = () => {
    setEditName(company?.name || "");
    setEditBrn(company?.businessRegistrationNumber || "");
    setEditTax(company?.taxIdentifier || "");
    setEditOpen(true);
  };

  const saveEdit = () => run(async () => {
    await API.put("/company", { name: editName.trim(), businessRegistrationNumber: editBrn.trim(), taxIdentifier: editTax.trim() });
    setEditOpen(false);
  }, "Company profile updated and submitted for verification");

  const canRemove = (m: Member) =>
    m._id !== myId && m.companyRole !== "owner" &&
    (membership?.role === "owner" || (membership?.role === "admin" && m.companyRole === "member"));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Company</h1>
        <p className="text-sm text-muted-foreground">Company profile, authorised users and invitations</p>
      </div>

      {loading ? (
        <div className="space-y-3">{[1, 2].map(i => <div key={i} className="h-40 rounded-xl bg-muted/40 animate-pulse" />)}</div>
      ) : error || !company || !membership ? (
        <GlassCard hover={false}>
          <p className="text-center py-12 text-muted-foreground text-sm">{error || "Company details are unavailable."}</p>
        </GlassCard>
      ) : (
        <>
          <GlassCard hover={false}>
            <div className="flex items-start justify-between gap-4 mb-4">
              <div className="flex items-center gap-3">
                <Building2 className="h-5 w-5 text-primary" />
                <div>
                  <h3 className="text-sm font-semibold">{company.name}</h3>
                  <p className="text-xs text-muted-foreground">Your role: {membership.role}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className={`status-badge ${VERIFICATION_STYLE[company.verificationStatus]}`}>{company.verificationStatus}</span>
                {membership.canEditCompany && (
                  <Button size="sm" variant="outline" className="h-8 text-xs" onClick={openEdit}>
                    <Pencil className="mr-1 h-3 w-3" /> Edit
                  </Button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
              <div><div className="text-xs text-muted-foreground">Customer ID</div><div className="font-mono">{company.customerId}</div></div>
              <div><div className="text-xs text-muted-foreground">Registration no. (CIN)</div><div className="font-mono">{company.businessRegistrationNumber || "—"}</div></div>
              <div><div className="text-xs text-muted-foreground">Tax id (GSTIN/PAN)</div><div className="font-mono">{company.taxIdentifier || "—"}</div></div>
              <div><div className="text-xs text-muted-foreground">Members</div><div>{members.length}</div></div>
            </div>
            {company.verificationStatus === "rejected" && company.rejectionReason && (
              <p className="mt-3 text-xs text-destructive">Verification rejected: {company.rejectionReason}</p>
            )}
            {company.kind === "individual" && (
              <p className="mt-3 text-xs text-muted-foreground">This account had no company name on record; add your company name with Edit.</p>
            )}
          </GlassCard>

          <GlassCard hover={false}>
            <h3 className="text-sm font-semibold mb-4">Authorised users</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground uppercase tracking-wider border-b border-border/50">
                    <th className="text-left py-2 pr-4">Name</th>
                    <th className="text-left py-2 pr-4">Email</th>
                    <th className="text-left py-2 pr-4">Role</th>
                    <th className="text-left py-2 pr-4">Last sign-in</th>
                    <th className="text-right py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map(m => (
                    <tr key={m._id} className="border-b border-border/30 last:border-0">
                      <td className="py-3 pr-4 text-xs font-medium">{m.name}{m._id === myId ? " (you)" : ""}</td>
                      <td className="py-3 pr-4 text-xs text-muted-foreground">{m.email}{!m.isEmailVerified ? " · email unverified" : ""}</td>
                      <td className="py-3 pr-4 text-xs">
                        {membership.canChangeRoles && m.companyRole !== "owner" && m._id !== myId ? (
                          <Select value={m.companyRole}
                            onValueChange={(v) => run(() => API.put(`/company/members/${m._id}/role`, { role: v }), "Role updated")}>
                            <SelectTrigger className="h-8 w-28 text-xs" aria-label={`Role for ${m.email}`}><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="admin">admin</SelectItem>
                              <SelectItem value="member">member</SelectItem>
                            </SelectContent>
                          </Select>
                        ) : m.companyRole}
                      </td>
                      <td className="py-3 pr-4 text-xs text-muted-foreground">{fmt(m.lastLoginAt)}</td>
                      <td className="py-3 text-right">
                        {canRemove(m) && (
                          <Button size="sm" variant="destructive" className="h-7 text-xs" disabled={busy}
                            onClick={() => run(() => API.post(`/company/members/${m._id}/remove`), `${m.email} removed and signed out`)}>
                            Remove
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>

          {membership.canInviteMembers && (
            <GlassCard hover={false}>
              <h3 className="text-sm font-semibold mb-4">Invite a colleague</h3>
              <div className="flex flex-col md:flex-row gap-3">
                <Input type="email" placeholder="colleague@company.com" aria-label="Invite email"
                  value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} className="md:flex-1" />
                <Select value={inviteRole} onValueChange={(v) => setInviteRole(v as "member" | "admin")}>
                  <SelectTrigger className="md:w-36" aria-label="Invite role"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="member">member</SelectItem>
                    {membership.canInviteAdmins && <SelectItem value="admin">admin</SelectItem>}
                  </SelectContent>
                </Select>
                <Button disabled={busy || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inviteEmail.trim())} onClick={sendInvite}>
                  <UserPlus className="mr-2 h-4 w-4" /> Send invitation
                </Button>
              </div>
              {lastDelivery && <p className="mt-3 text-xs text-warning">{lastDelivery}</p>}

              {invitations.length > 0 && (
                <div className="mt-5 space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Pending invitations</h4>
                  {invitations.map(inv => (
                    <div key={inv._id} className="flex items-center justify-between text-xs">
                      <span>{inv.email} · {inv.role} · expires {fmt(inv.expiresAt)}</span>
                      <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy}
                        onClick={() => run(() => API.post(`/company/invitations/${inv._id}/revoke`), "Invitation revoked")}>
                        <XCircle className="mr-1 h-3 w-3" /> Revoke
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          )}
        </>
      )}

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit company profile</DialogTitle>
            <DialogDescription>Changes send the company back to AFIS for verification.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <label className="kpi-label" htmlFor="company-name">Company name</label>
              <Input id="company-name" value={editName} onChange={(e) => setEditName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="kpi-label" htmlFor="company-brn">Registration no. (CIN)</label>
              <Input id="company-brn" value={editBrn} onChange={(e) => setEditBrn(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="kpi-label" htmlFor="company-tax">Tax id (GSTIN/PAN)</label>
              <Input id="company-tax" value={editTax} onChange={(e) => setEditTax(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setEditOpen(false)}>Cancel</Button>
            <Button size="sm" disabled={busy || editName.trim().length < 2} onClick={saveEdit}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
