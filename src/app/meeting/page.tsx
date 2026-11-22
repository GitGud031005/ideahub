import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MeetingRoom } from "@/components/meeting-room";
import { meetingsEnabled } from "@/server/meetings/config";

export const metadata: Metadata = { title: "Phòng họp" };

export default function MeetingPage() {
  if (!meetingsEnabled()) notFound();
  return <MeetingRoom />;
}
