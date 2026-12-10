import { useState } from "react";
import {
  getPaginatedUsers,
  updateIsUserAdminById,
  useQuery,
} from "wasp/client/operations";
import type { User } from "wasp/entities";
import { useDebounce } from "../client/hooks/useDebounce";
import { Seo } from "../site/Seo";

// Accounts only. Waitlist entries live in Supabase (Table editor > waitlist).
export function AdminUsersPage({ user }: { user: User }) {
  const [page, setPage] = useState(0);
  const [q, setQ] = useState("");
  const query = useDebounce(q, 300);
  const { data, isLoading, error } = useQuery(
    getPaginatedUsers,
    { skipPages: page, emailContains: query || undefined },
    { enabled: user.isAdmin },
  );

  return (
    <main id="main" className="page wide-page">
      <Seo title="Admin | Upsideboard" description="Accounts." path="/admin" noindex />
      <h1 className="hd">Accounts</h1>
      {!user.isAdmin ? (
        <p>This page is for admins.</p>
      ) : (
        <>
          <p>
            Accounts created with Upsideboard log-in. Waitlist entries are in
            Supabase, Table editor, <code>waitlist</code>.
          </p>
          <label className="fld">
            Search by email
            <input value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} maxLength={200} />
          </label>
          {isLoading && <p className="lab">Loading…</p>}
          {error && <p className="msg err">Could not load accounts.</p>}
          {data && (
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>Email</th><th>Created</th><th>Admin</th></tr></thead>
                <tbody>
                  {data.users.map((u) => (
                    <tr key={u.id}>
                      <td>{u.email ?? u.username}</td>
                      <td>{new Date(u.createdAt).toLocaleDateString("en")}</td>
                      <td>
                        <label className="box">
                          <input
                            type="checkbox"
                            checked={u.isAdmin}
                            disabled={u.id === user.id}
                            onChange={(e) => updateIsUserAdminById({ id: u.id, isAdmin: e.target.checked })}
                          />
                          <span className="vh">Admin</span>
                        </label>
                      </td>
                    </tr>
                  ))}
                  {data.users.length === 0 && (<tr><td colSpan={3}>No accounts yet.</td></tr>)}
                </tbody>
              </table>
            </div>
          )}
          {data && data.totalPages > 1 && (
            <div className="actions">
              <button type="button" className="chip" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
              <span className="lab">Page {page + 1} of {data.totalPages}</span>
              <button type="button" className="chip" disabled={page + 1 >= data.totalPages} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          )}
        </>
      )}
    </main>
  );
}
