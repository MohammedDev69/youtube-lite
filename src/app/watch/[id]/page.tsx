import type { Metadata } from "next";
import { WatchShell } from "@/components/watch-shell";

export const metadata: Metadata = {
  title: "Watch — YouTube Lite",
  robots: { index: false },
};

export default async function WatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <WatchShell id={id} />;
}