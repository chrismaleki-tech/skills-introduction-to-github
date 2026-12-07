export type DemoRequestRow = {
  id: string;
  createdAt: Date;
  name: string;
  email: string;
  company: string;
  role: string;
  teamSize: string;
  channel: string;
};

const whenFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export function DemoRequestsTable({ rows }: { rows: DemoRequestRow[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full text-sm">
        <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
          <tr>
            <th className="px-3 py-2 font-medium">When (UTC)</th>
            <th className="px-3 py-2 font-medium">Name</th>
            <th className="px-3 py-2 font-medium">Work email</th>
            <th className="px-3 py-2 font-medium">Company</th>
            <th className="px-3 py-2 font-medium">Role</th>
            <th className="px-3 py-2 font-medium">Sales team size</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={6} className="px-3 py-8 text-center text-muted">
                No demo requests yet. Submissions from the homepage form appear here.
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={row.id} className="border-t border-line">
                <td className="whitespace-nowrap px-3 py-2 text-muted">{whenFormat.format(row.createdAt)}</td>
                <td className="px-3 py-2 font-medium">{row.name}</td>
                <td className="px-3 py-2">
                  <a className="text-brand hover:underline" href={`mailto:${row.email}`}>
                    {row.email}
                  </a>
                </td>
                <td className="px-3 py-2">{row.company || "—"}</td>
                <td className="px-3 py-2">{row.role}</td>
                <td className="px-3 py-2">
                  <div>{row.teamSize}</div>
                  <div className="text-xs text-muted">{row.channel}</div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
