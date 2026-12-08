import { useEffect } from "react";
import { Route, Routes } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { UNAUTHORIZED_EVENT } from "./api/client";
import { qk } from "./api/queries";
import { RequireAuth } from "./components/AuthGate";
import { AdminAuditPage } from "./pages/AdminAuditPage";
import { AdminPortionsPage } from "./pages/AdminPortionsPage";
import { AdminUsersPage } from "./pages/AdminUsersPage";
import { LoginPage } from "./pages/LoginPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { SetupPage } from "./pages/SetupPage";
import { WorkspacePage } from "./pages/WorkspacePage";

export const APP_NAME = "Dataset Review Studio";

export function App() {
  const queryClient = useQueryClient();

  useEffect(() => {
    function onUnauthorized() {
      queryClient.invalidateQueries({ queryKey: qk.me });
    }
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [queryClient]);

  return (
    <Routes>
      <Route path="/setup" element={<SetupPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <WorkspacePage />
          </RequireAuth>
        }
      />
      <Route
        path="/admin/users"
        element={
          <RequireAuth admin>
            <AdminUsersPage />
          </RequireAuth>
        }
      />
      <Route
        path="/admin/portions"
        element={
          <RequireAuth admin>
            <AdminPortionsPage />
          </RequireAuth>
        }
      />
      <Route
        path="/admin/audit"
        element={
          <RequireAuth admin>
            <AdminAuditPage />
          </RequireAuth>
        }
      />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
