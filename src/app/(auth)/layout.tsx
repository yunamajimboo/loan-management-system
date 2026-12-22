import type { ReactNode } from "react";
export default function AuthLayout({ children }: { children: ReactNode }) {
  return <div className="auth"><p className="brand">Loan Management</p><section className="panel">{children}</section></div>;
}
