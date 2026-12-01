import type { Metadata } from "next";
import Link from "next/link";
import { Inter, JetBrains_Mono } from "next/font/google";
import { configStatus } from "@/lib/config";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const mono = JetBrains_Mono({ variable: "--font-mono-face", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Glowleaf · Creator Outreach Agent",
  description: "Upload a creator roster; AI reads replies, rules negotiate fees, the manager gets one summary.",
};

function Pill({ on, label }: { on: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-xs text-muted">
      <span className={`h-1.5 w-1.5 rounded-full ${on ? "bg-leaf" : "bg-[#c4c6bd]"}`} aria-hidden />
      {label}
    </span>
  );
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  const s = configStatus();
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable} antialiased`}>
      <body className="min-h-screen">
        <header className="border-b border-line bg-surface">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-6">
              <Link href="/" className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-leaf text-sm font-bold text-white" aria-hidden>
                  G
                </span>
                <span className="leading-tight">
                  <span className="block text-sm font-semibold">Glowleaf</span>
                  <span className="block text-xs text-muted">Creator Outreach Agent</span>
                </span>
              </Link>
              <nav className="flex items-center gap-1 text-sm">
                <Link href="/" className="rounded-md px-3 py-1.5 font-medium text-muted hover:bg-bg hover:text-ink">Dashboard</Link>
                <Link href="/campaigns/new" className="rounded-md px-3 py-1.5 font-medium text-muted hover:bg-bg hover:text-ink">New campaign</Link>
                <Link href="/docs" className="rounded-md px-3 py-1.5 font-medium text-muted hover:bg-bg hover:text-ink">How it works</Link>
              </nav>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Pill on={s.gemini} label={s.gemini ? "Gemini Flash" : "AI fallback rules"} />
              <Pill on={s.resend} label={s.resend ? "Resend email" : "Email: demo only"} />
              <Pill on={s.storage === "supabase"} label={s.storage === "supabase" ? "Supabase" : "In-memory store"} />
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">{children}</main>
        <footer className="mx-auto max-w-7xl px-4 pb-8 text-xs text-muted sm:px-6">
          AI reads replies; deterministic rules decide every fee. Simulated emails are labelled and never delivered.
        </footer>
      </body>
    </html>
  );
}
