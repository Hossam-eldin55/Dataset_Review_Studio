import { NavLink, useNavigate } from "react-router-dom";
import { useLogout, useMe } from "../api/queries";
import { useToast } from "./Toast";
import { useUnsavedGuard } from "./UnsavedGuard";

export function AppShell({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const logout = useLogout();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const { dirty, confirmDiscard } = useUnsavedGuard();

  const user = me.data?.user;

  function guardNavigation(event: React.MouseEvent) {
    if (!dirty) return;
    const anchor = (event.target as Element).closest("a");
    if (!anchor) return;
    if (!confirmDiscard()) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  async function handleLogout() {
    if (!confirmDiscard()) return;
    try {
      await logout.mutateAsync();
      navigate("/login", { replace: true });
    } catch {
      pushToast("Could not log out. Try again.", "error");
    }
  }

  return (
    <div className="shell">
      <header className="shell__header" onClickCapture={guardNavigation}>
        <NavLink to="/" className="brand" end>
          <span className="brand__mark" aria-hidden="true">
            DRS
          </span>
          <span className="brand__text">Dataset Review Studio</span>
        </NavLink>
        <nav className="shell__nav" aria-label="Main">
          <NavLink to="/" end>
            Review
          </NavLink>
          {user?.role === "admin" && (
            <>
              <NavLink to="/admin/users">Users</NavLink>
              <NavLink to="/admin/portions">Portions</NavLink>
              <NavLink to="/admin/audit">Audit</NavLink>
            </>
          )}
        </nav>
        <div className="shell__account">
          {user && (
            <span className="shell__user">
              {user.name}
              <span className="pill pill--role">{user.role}</span>
            </span>
          )}
          <button
            type="button"
            className="button button--ghost"
            onClick={handleLogout}
            disabled={logout.isPending}
          >
            Log out
          </button>
        </div>
      </header>
      <main className="shell__main">{children}</main>
    </div>
  );
}
