// Icon, colour and one line for each demo topic. The list itself lives with the booking rules (the server uses it too).
import { BarChart3, Building2, CalendarCheck, ClipboardList, FileText, IndianRupee, ScanLine, Trophy, type LucideIcon } from "lucide-react";
import { THEMES, type ShowcaseTheme } from "@/components/landing/themes";
import type { TopicId } from "../../../supabase/functions/book-demo/rules";

const LOOK: Record<TopicId, { icon: LucideIcon; theme: ShowcaseTheme; hint: string }> = {
  tests: { icon: FileText, theme: "coral", hint: "Pick chapters, get a paper with its answer key" },
  checking: { icon: ScanLine, theme: "green", hint: "Handwritten copies checked question by question" },
  attendance: { icon: CalendarCheck, theme: "lavender", hint: "Mark the class and enter test marks together" },
  analytics: { icon: BarChart3, theme: "aqua", hint: "Who is improving and who needs help" },
  institute: { icon: Building2, theme: "orange", hint: "Classes, batches, teachers and students" },
  assignments: { icon: ClipboardList, theme: "magenta", hint: "Give work and collect it with a link" },
  contests: { icon: Trophy, theme: "butter", hint: "Timed tests with a leaderboard" },
  plans: { icon: IndianRupee, theme: "pink", hint: "What it costs for your number of students" },
};
export const topicLook = (id: TopicId) => ({ ...LOOK[id], colors: THEMES[LOOK[id].theme] });
export const DEFAULT_COLORS = THEMES.coral;
