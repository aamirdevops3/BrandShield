import React from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useSession } from "./lib/session";
import { AppShell } from "./components/Layout";
import Landing from "./pages/Landing";
import Legal from "./pages/Legal";
import { Login, Register, VerifyEmail, ForgotPassword, ResetPassword, Invite } from "./pages/Auth";
import Onboarding from "./pages/Onboarding";
import Dashboard from "./pages/Dashboard";
import Brands from "./pages/Brands";
import BrandDetail from "./pages/BrandDetail";
import Assets from "./pages/Assets";
import Scans from "./pages/Scans";
import Detections from "./pages/Detections";
import DetectionDetail from "./pages/DetectionDetail";
import Requests from "./pages/Requests";
import RequestDetail from "./pages/RequestDetail";
import Reports from "./pages/Reports";
import Settings from "./pages/Settings";
import Admin from "./pages/Admin";
import NotFound from "./pages/NotFound";

export default function App() {
  const { singleCompany, loading } = useSession();
  // Single-company mode: no marketing site, onboarding wizard or platform console.
  if (loading) return null;
  return (
    <Routes>
      <Route path="/" element={singleCompany ? <Navigate to="/dashboard" replace /> : <Landing />} />
      <Route path="/legal" element={<Legal />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/invite" element={<Invite />} />
      <Route path="/onboarding" element={singleCompany ? <Navigate to="/dashboard" replace /> : <Onboarding />} />
      <Route element={<AppShell />}>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/brands" element={<Brands />} />
        <Route path="/brands/:id" element={<BrandDetail />} />
        <Route path="/assets" element={<Assets />} />
        <Route path="/scans" element={<Scans />} />
        <Route path="/detections" element={<Detections />} />
        <Route path="/detections/:id" element={<DetectionDetail />} />
        <Route path="/requests" element={<Requests />} />
        <Route path="/requests/:id" element={<RequestDetail />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/settings/:tab" element={<Settings />} />
        <Route path="/admin" element={singleCompany ? <Navigate to="/dashboard" replace /> : <Admin />} />
      </Route>
      <Route path="/app" element={<Navigate to="/dashboard" replace />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
