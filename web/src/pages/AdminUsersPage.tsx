import { useState } from "react";
import { errorMessage } from "../api/client";
import {
  useAdminUsers,
  useCreateUser,
  useMe,
  useResetPassword,
  useUpdateUser,
} from "../api/queries";
import type { Role, UserPublic } from "../api/types";
import { AppShell } from "../components/AppShell";
import { useToast } from "../components/Toast";

export function AdminUsersPage() {
  const me = useMe();
  const { pushToast } = useToast();
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const users = useAdminUsers(appliedSearch);
  const createUser = useCreateUser();
  const updateUser = useUpdateUser();
  const resetPassword = useResetPassword();

  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("reviewer");

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    try {
      await createUser.mutateAsync({ email, name, password, role });
      pushToast(`Created ${email}.`, "success");
      setEmail("");
      setName("");
      setPassword("");
      setRole("reviewer");
    } catch (caught) {
      pushToast(errorMessage(caught), "error");
    }
  }

  async function toggleDisabled(user: UserPublic) {
    try {
      await updateUser.mutateAsync({ id: user.id, is_disabled: !user.is_disabled });
      pushToast(user.is_disabled ? `Enabled ${user.email}.` : `Disabled ${user.email}.`, "success");
    } catch (caught) {
      pushToast(errorMessage(caught), "error");
    }
  }

  async function changeRole(user: UserPublic, nextRole: Role) {
    try {
      await updateUser.mutateAsync({ id: user.id, role: nextRole });
      pushToast(`Set ${user.email} to ${nextRole}.`, "success");
    } catch (caught) {
      pushToast(errorMessage(caught), "error");
    }
  }

  async function handleResetPassword(user: UserPublic) {
    const next = window.prompt(`New password for ${user.email}:`);
    if (!next) return;
    try {
      await resetPassword.mutateAsync({ id: user.id, password: next });
      pushToast("Password reset. Existing sessions were revoked.", "success");
    } catch (caught) {
      pushToast(errorMessage(caught), "error");
    }
  }

  return (
    <AppShell>
      <div className="admin-page">
        <header className="page-header">
          <div>
            <p className="eyebrow">Admin</p>
            <h1>Users</h1>
          </div>
          <form
            className="inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              setAppliedSearch(search.trim());
            }}
          >
            <input
              type="search"
              placeholder="Search name or email"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <button type="submit" className="button button--small">
              Search
            </button>
          </form>
        </header>

        <section className="panel">
          <div className="panel__header">
            <h2>Create user</h2>
          </div>
          <form className="form-grid" onSubmit={handleCreate}>
            <label className="field">
              <span>Email</span>
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>Name</span>
              <input value={name} onChange={(event) => setName(event.target.value)} required />
            </label>
            <label className="field">
              <span>Password</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={10}
                required
              />
            </label>
            <label className="field">
              <span>Role</span>
              <select value={role} onChange={(event) => setRole(event.target.value as Role)}>
                <option value="reviewer">Reviewer</option>
                <option value="admin">Admin</option>
              </select>
            </label>
            <div className="form-grid__actions">
              <button type="submit" className="button button--primary" disabled={createUser.isPending}>
                {createUser.isPending ? "Creating…" : "Create user"}
              </button>
            </div>
          </form>
        </section>

        <section className="panel">
          <div className="panel__header">
            <h2>All users</h2>
            <span className="muted">{users.data?.items.length ?? 0} users</span>
          </div>
          {users.isLoading ? (
            <p className="muted">Loading users…</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {(users.data?.items ?? []).map((user) => (
                  <tr key={user.id}>
                    <td>
                      {user.name}
                      {user.id === me.data?.user.id && <span className="pill">you</span>}
                    </td>
                    <td>{user.email}</td>
                    <td>
                      <select
                        value={user.role}
                        onChange={(event) => void changeRole(user, event.target.value as Role)}
                        disabled={updateUser.isPending}
                      >
                        <option value="reviewer">reviewer</option>
                        <option value="admin">admin</option>
                      </select>
                    </td>
                    <td>
                      <span className={`badge ${user.is_disabled ? "badge--rejected" : "badge--accepted"}`}>
                        {user.is_disabled ? "disabled" : "active"}
                      </span>
                    </td>
                    <td className="table__actions">
                      <button
                        type="button"
                        className="button button--small button--ghost"
                        onClick={() => void toggleDisabled(user)}
                        disabled={updateUser.isPending}
                      >
                        {user.is_disabled ? "Enable" : "Disable"}
                      </button>
                      <button
                        type="button"
                        className="button button--small button--ghost"
                        onClick={() => void handleResetPassword(user)}
                      >
                        Reset password
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </AppShell>
  );
}
