"use client";

import { useEffect, useState, type FormEvent } from "react";
import { PageHeader, DataCard, ActionButton, StatusBadge } from "@/components/ui/enterprise";

export default function ApiCredentialsPage() {
  const [orgId, setOrgId] = useState("");
  const [credentials, setCredentials] = useState<Array<Record<string, unknown>>>([]);
  const [name, setName] = useState("HMS-Webhook-Key");
  const [kind, setKind] = useState<"HOSPITAL_HR" | "PAYROLL" | "GENERIC">("HOSPITAL_HR");
  const [createdOnce, setCreatedOnce] = useState<Record<string, unknown> | null>(null);

  async function loadAll() {
    const [o, ig] = await Promise.all([
      fetch("/api/v1/organizations").then((r) => r.json()),
      fetch("/api/v1/integrations").then((r) => r.json()),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (ig.ok) setCredentials(ig.data.credentials ?? []);
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function createCred(e: FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/v1/integrations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "CREATE_CREDENTIAL",
        organizationId: orgId,
        name,
        kind,
        scopes: ["integrations:webhook"],
      }),
    }).then((r) => r.json());
    if (res.ok) {
      setCreatedOnce(res.data);
      await loadAll();
    }
  }

  async function rotateCred(id: string, prevName: string) {
    const res = await fetch("/api/v1/integrations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "CREATE_CREDENTIAL",
        organizationId: orgId,
        name: `${prevName}-rotated`,
        kind,
        rotateCredentialId: id,
      }),
    }).then((r) => r.json());
    if (res.ok) {
      setCreatedOnce(res.data);
      await loadAll();
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="مفاتيح API وتدوير الأسرار / API Credentials & Key Rotation"
        subtitle="SHA-256 hashed API keys & AES-256-GCM encrypted HMAC secrets — plaintext secrets are never stored or returned after creation (§16, §29)"
      />

      {createdOnce && (
        <div className="p-3 bg-amber-50 border border-amber-300 rounded-lg text-xs font-mono space-y-1">
          <div className="font-sans font-bold text-amber-900">Copy these one-time credentials now:</div>
          <div>API_KEY={String(createdOnce.apiKeyOnce)}</div>
          <div>SIGNING_SECRET={String(createdOnce.signingSecretOnce)}</div>
        </div>
      )}

      <DataCard title="إنشاء مفتاح تكامل جديد / Create API Credential">
        <form onSubmit={createCred} className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <input required value={name} onChange={(e) => setName(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <select value={kind} onChange={(e) => setKind(e.target.value as "HOSPITAL_HR")} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
            <option value="HOSPITAL_HR">HOSPITAL_HR</option>
            <option value="PAYROLL">PAYROLL</option>
            <option value="GENERIC">GENERIC</option>
          </select>
          <ActionButton type="submit">+ Generate Key</ActionButton>
        </form>
      </DataCard>

      <DataCard title={`المفاتيح المسجلة (${credentials.length})`}>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="py-2 px-3 text-start">Name</th>
              <th className="py-2 px-3 text-start">Prefix</th>
              <th className="py-2 px-3 text-start">Kind</th>
              <th className="py-2 px-3 text-start">Status</th>
              <th className="py-2 px-3 text-start">Rotate</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {credentials.map((c) => (
              <tr key={String(c.id)}>
                <td className="py-2 px-3 font-medium">{String(c.name)}</td>
                <td className="py-2 px-3 font-mono">{String(c.keyPrefix)}</td>
                <td className="py-2 px-3">{String(c.kind)}</td>
                <td className="py-2 px-3"><StatusBadge value={String(c.status)} /></td>
                <td className="py-2 px-3">
                  {c.status === "ACTIVE" && (
                    <ActionButton variant="secondary" onClick={() => void rotateCred(String(c.id), String(c.name))}>
                      Rotate Key
                    </ActionButton>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataCard>
    </div>
  );
}
