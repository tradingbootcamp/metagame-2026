export const when = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Los_Angeles",
});

export type RevokedKeyRow = {
  id: string;
  label: string;
  start: string;
  /** Shown only where keys span accounts. */
  owner?: string;
  email?: string;
  created: string;
  lastUsed: string | null;
  revoked: string;
};

export const isRevoked = <T extends { revoked: string | null }>(
  k: T,
): k is T & { revoked: string } => k.revoked !== null;

/** Revoked keys, collapsed by default under the active ones. */
export default function RevokedKeys({ rows }: { rows: RevokedKeyRow[] }) {
  if (rows.length === 0) return null;
  const owners = rows.some((k) => k.owner);
  return (
    <details className="rounded-xl border border-line bg-white shadow-sm">
      <summary className="cursor-pointer px-4 py-2 text-sm font-medium text-navy">
        Revoked ({rows.length})
      </summary>
      <div className="overflow-x-auto border-t border-line">
        <table className="w-full text-left text-sm text-ink/60">
          <thead className="text-xs tracking-wide text-ink/50 uppercase">
            <tr>
              <th className="px-4 py-2 font-medium">Label</th>
              <th className="px-4 py-2 font-medium">Key</th>
              {owners && <th className="px-4 py-2 font-medium">Account</th>}
              <th className="px-4 py-2 font-medium">Created</th>
              <th className="px-4 py-2 font-medium">Last used</th>
              <th className="px-4 py-2 font-medium">Revoked</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((k) => (
              <tr key={k.id}>
                <td className="px-4 py-2">{k.label || "—"}</td>
                <td className="px-4 py-2 font-mono text-xs">{k.start}…</td>
                {owners && (
                  <td className="px-4 py-2">
                    {k.owner}{" "}
                    <span className="font-mono text-xs text-ink/50">
                      {k.email}
                    </span>
                  </td>
                )}
                <td className="px-4 py-2 whitespace-nowrap">{k.created}</td>
                <td className="px-4 py-2 whitespace-nowrap">
                  {k.lastUsed ?? "never"}
                </td>
                <td className="px-4 py-2 whitespace-nowrap">{k.revoked}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
