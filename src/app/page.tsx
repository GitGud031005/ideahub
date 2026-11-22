import { Dashboard } from "@/components/dashboard";
import { meetingsEnabled } from "@/server/meetings/config";
export default function Home() { return <Dashboard meetingEnabled={meetingsEnabled()}/>; }
