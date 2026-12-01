import type { Metadata } from "next";
import Link from "next/link";
import { JetBrains_Mono, Space_Grotesk } from "next/font/google";
import { StatusBadge } from "@/components/ui";
import { configStatus } from "@/lib/config";
import "./globals.css";

const grotesk = Space_Grotesk({ variable: "--font-grotesk", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const mono = JetBrains_Mono({ variable: "--font-mono-face", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Glowleaf · Creator Outreach Agent",
  description: "Upload a creator roster; AI reads replies, rules negotiate fees, the manager gets one summary.",
};

const NAV = [
  { href: "/", label: "01. Dashboard" },
  { href: "/campaigns/new", label: "02. New campaign" },
  { href: "/docs", label: "03. How it works" },
];

export default function RootLayout({ children }: LayoutProps<"/">) {
  const s = configStatus();
  return (
    <html lang="en" className={`${grotesk.variable} ${mono.variable} antialiased`}>
      <head>
        <link rel="preconnect" href="https://api.fontshare.com" />
        <link rel="stylesheet" href="https://api.fontshare.com/v2/css?f[]=general-sans@400,500,600&display=swap" />
      </head>
      <body className="min-h-screen">
        <header className="fixed inset-x-0 top-0 z-50 border-b border-line bg-paper">
          <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
            <Link href="/" className="flex items-center gap-3">
              <span className="grid h-8 w-8 place-items-center bg-forest text-white" aria-hidden>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M5 19c0-8 6-14 14-14 0 8-6 14-14 14Z" />
                  <path d="M5 19 13 11" />
                </svg>
              </span>
              <span className="display text-sm font-semibold tracking-tight text-forest">Glowleaf</span>
            </Link>
            <nav className="hidden items-center gap-6 md:flex">
              {NAV.map((n) => (
                <Link key={n.href} href={n.href} className="font-mono text-[10px] uppercase tracking-[0.1em] text-grid hover:text-forest">
                  {n.label}
                </Link>
              ))}
            </nav>
            <div className="flex items-center gap-2">
              <a href="/Glowleaf_Input_Template.xlsx" download className="btn btn-secondary hidden sm:inline-flex">Template</a>
              <Link href="/campaigns/new" className="btn btn-primary">New campaign</Link>
            </div>
          </div>
          <nav className="flex gap-4 overflow-x-auto border-t border-line px-4 py-2 md:hidden">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className="font-mono text-[10px] uppercase tracking-[0.1em] whitespace-nowrap text-grid">
                {n.label}
              </Link>
            ))}
          </nav>
        </header>
        <main className="mx-auto max-w-7xl px-4 pb-12 pt-28 sm:px-6 md:pt-24">{children}</main>
        <footer className="border-t border-line bg-paper">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
            <div className="flex flex-wrap gap-2">
              <StatusBadge label={s.gemini ? "Gemini Flash" : "AI: rules fallback"} dot={s.gemini ? "var(--forest)" : "#c4c4bf"} tone={s.gemini ? "forest" : "muted"} />
              <StatusBadge label={s.storage === "supabase" ? "Supabase" : "In-memory store"} dot={s.storage === "supabase" ? "var(--forest)" : "#c4c4bf"} tone={s.storage === "supabase" ? "forest" : "muted"} />
              <StatusBadge label={s.resend ? "Resend email" : "Email: demo only"} dot={s.resend ? "var(--forest)" : "#c4c4bf"} tone={s.resend ? "forest" : "muted"} />
            </div>
            <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">AI reads replies · Rules decide every fee</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
