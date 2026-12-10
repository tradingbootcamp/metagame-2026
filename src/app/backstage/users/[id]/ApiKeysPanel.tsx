"use client";

import { useState, useTransition } from "react";
import { revokeKey } from "../../api-keys/actions";
import RevokedKeys, { isRevoked } from "../../api-keys/RevokedKeys";
import { smallButtonClass } from "../../ui";

export type UserKeyRow = {
  id: string;
  label: string;
  start: string;
  enabled: boolean;
  created: string;
  lastUsed: string | null;
  revoked: string | null;
};

export default function ApiKeysPanel({ rows }: { rows: UserKeyRow[] }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const active = rows.filter((k) => !isRevoked(k));

  return (
    <div className="space-y-3">
      {active.length === 0 ? (
        <p className="text-sm text-ink/50">No active keys.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs tracking-wide text-ink/50 uppercase">
              <tr>
                <th className="py-2 pr-4 font-medium">Label</th>
                <th className="py-2 pr-4 font-medium">Key</th>
                <th className="py-2 pr-4 font-medium">Created</th>
                <th className="py-2 pr-4 font-medium">Last used</th>
                <th className="py-2 pr-4 font-medium">Status</th>
                <th className="py-2 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {active.map((k) => (
                <tr key={k.id} className={k.enabled ? "" : "text-ink/50"}>
                  <td className="py-2 pr-4">{k.label || "—"}</td>
                  <td className="py-2 pr-4 font-mono text-xs">{k.start}…</td>
                  <td className="py-2 pr-4 whitespace-nowrap">{k.created}</td>
                  <td className="py-2 pr-4 whitespace-nowrap">
                    {k.lastUsed ?? "never"}
                  </td>
                  <td className="py-2 pr-4">
                    {k.enabled ? "Active" : "Disabled"}
                  </td>
                  <td className="py-2 text-right">
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() =>
                        startTransition(async () => {
                          setError((await revokeKey(k.id)).error ?? null);
                        })
                      }
                      className={`${smallButtonClass} hover:border-meeple hover:text-meeple`}
                    >
                      Revoke
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <p className="text-sm text-meeple">{error}</p>}
      <RevokedKeys rows={rows.filter(isRevoked)} />
    </div>
  );
}
