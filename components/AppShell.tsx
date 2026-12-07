"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Clapperboard,
  LayoutGrid,
  Plus,
  Scissors,
  Settings2,
  Shapes,
  Sparkles,
} from "lucide-react";
import type { ProviderStatus } from "@/lib/types";

const NAV = [
  { href: "/", label: "Home", icon: LayoutGrid },
  { href: "/editor", label: "AI Editor", icon: Clapperboard },
  { href: "/quick", label: "Quick Editor", icon: Scissors },
  { href: "/templates", label: "Templates", icon: Shapes },
  { href: "/settings", label: "Settings", icon: Settings2 },
];

function Logo() {
  return (
    <span className="flex items-end gap-[3px]" aria-hidden>
      <span className="w-[3px] rounded-full bg-white" style={{ height: 9 }} />
      <span className="w-[3px] rounded-full bg-white" style={{ height: 20 }} />
      <span className="w-[3px] rounded-full bg-white" style={{ height: 13 }} />
      <span className="w-[3px] rounded-full bg-white" style={{ height: 25 }} />
      <span className="w-[3px] rounded-full bg-white" style={{ height: 11 }} />
    </span>
  );
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isEditor = pathname === "/editor" || pathname === "/quick";
  const [status, setStatus] = useState<ProviderStatus | null>(null);

  useEffect(() => {
    fetch("/api/status")
      .then((r) => r.json())
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-[220px] flex-col border-r border-line bg-panel md:flex">
        <div className="flex h-[72px] items-center gap-2.5 px-5">
          <Logo />
          <span className="text-[19px] font-bold tracking-[-0.06em]">cue</span>
          <span className="ml-auto chip !h-[19px] !px-2 !text-[8px]">beta</span>
        </div>

        <nav className="mt-3 flex flex-col gap-1 px-3" aria-label="Main">
          {NAV.map((item, i) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`focus-ring flex h-10 items-center gap-3 rounded-[2px] px-3 text-[13px] font-medium transition-colors ${
                  active
                    ? "bg-neutral-800 text-neutral-50"
                    : "text-neutral-400 hover:bg-neutral-900 hover:text-neutral-50"
                }`}
                aria-current={active ? "page" : undefined}
              >
                <span className="font-mono text-[10px] text-neutral-500" aria-hidden>
                  [{String(i + 1).padStart(2, "0")}]
                </span>
                <Icon size={16} strokeWidth={1.8} className={active ? "text-accent" : ""} />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="mt-9 px-5">
          <p className="label !mb-3">Workspace</p>
          <Link
            href="/templates/new"
            className="focus-ring group flex items-center gap-2 text-[12px] text-neutral-400 transition-colors hover:text-neutral-50"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-[2px] border border-line bg-neutral-900 transition-colors group-hover:border-white/50">
              <Plus size={13} className="transition-colors group-hover:text-white" />
            </span>
            New template
          </Link>
        </div>

        <div className="mt-auto p-3">
          <Link
            href="/settings"
            className={`focus-ring block rounded-[2px] border p-3 transition-colors ${
              status?.configured
                ? "border-line bg-neutral-900 hover:border-neutral-500"
                : "border-amber-400/30 bg-amber-400/[0.06] hover:border-amber-400/50"
            }`}
          >
            <div className="flex items-center gap-2">
              <span
                className={`live-dot h-1.5 w-1.5 rounded-full ${
                  status?.configured ? "bg-white" : "bg-amber-400"
                }`}
              />
              <span className="text-[11px] font-semibold">
                {status === null
                  ? "Checking AI…"
                  : status.configured
                    ? "AI connected"
                    : "Add an API key"}
              </span>
            </div>
            <p className="mt-1.5 truncate font-mono text-[10px] text-neutral-400">
              {status?.configured
                ? `${status.provider} · ${status.model}`
                : "Settings → AI provider"}
            </p>
          </Link>
          <div className="mt-3 flex items-center gap-2 px-2 text-[10px] text-neutral-500">
            <Sparkles size={11} />
            <span>Cue v0.1 · local first</span>
          </div>
        </div>
      </aside>

      {!isEditor && (
        <div className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-panel/95 px-4 backdrop-blur md:hidden">
          <Link href="/" className="focus-ring flex items-center gap-2.5">
            <Logo />
            <span className="text-[17px] font-bold tracking-[-0.06em]">cue</span>
          </Link>
          <div className="flex items-center gap-3">
            <span
              className={`live-dot h-1.5 w-1.5 rounded-full ${
                status?.configured ? "bg-white" : "bg-amber-400"
              }`}
              title={status?.configured ? "AI connected" : "Add an API key"}
            />
            <Link href="/templates/new" className="btn btn-primary btn-sm focus-ring">
              <Plus size={13} /> New template
            </Link>
          </div>
        </div>
      )}

      <main className={`min-w-0 md:ml-[220px] ${isEditor ? "" : "pb-16 md:pb-0"}`}>
        {children}
      </main>

      {!isEditor && (
        <nav
          className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-panel/95 backdrop-blur md:hidden"
          aria-label="Mobile"
        >
          {NAV.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`focus-ring flex h-14 flex-col items-center justify-center gap-1 text-[9px] font-medium transition-colors ${
                  active ? "text-accent" : "text-neutral-400"
                }`}
                aria-current={active ? "page" : undefined}
              >
                <Icon size={17} strokeWidth={1.8} />
                {item.label}
              </Link>
            );
          })}
        </nav>
      )}
    </div>
  );
}
