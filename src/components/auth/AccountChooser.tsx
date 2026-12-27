// First step of login and signup: teacher or student.
import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import type { LoginAs } from "@/lib/teacherLogin";

const SchoolArt = () => (
  <svg viewBox="0 0 64 64" className="h-14 w-14 shrink-0" aria-hidden="true">
    <path d="M32 12V4" stroke="#1B1B1B" strokeWidth="2" strokeLinecap="round" />
    <path d="M33 4h11l-3 3.5 3 3.5H33z" fill="#F95D6A" />
    <rect x="5" y="30" width="54" height="28" rx="3" fill="#FFB020" />
    <path d="M32 11 50 27v31H14V27z" fill="#FFCB57" />
    <circle cx="32" cy="29" r="6" fill="#fff" />
    <path d="M32 25.5V29l2.6 1.6" stroke="#1B1B1B" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M26 58V46a6 6 0 0 1 12 0v12z" fill="#fff" />
    <rect x="8" y="38" width="4" height="7" rx="1" fill="#fff" /><rect x="52" y="38" width="4" height="7" rx="1" fill="#fff" />
  </svg>
);

const BagArt = () => (
  <svg viewBox="0 0 64 64" className="h-14 w-14 shrink-0" aria-hidden="true">
    <path d="M24 14v-3a8 8 0 0 1 16 0v3" fill="none" stroke="#1587C9" strokeWidth="4" />
    <rect x="6" y="34" width="8" height="18" rx="4" fill="#1587C9" /><rect x="50" y="34" width="8" height="18" rx="4" fill="#1587C9" />
    <path d="M12 32a20 20 0 0 1 40 0v22a5 5 0 0 1-5 5H17a5 5 0 0 1-5-5z" fill="#7CC6FE" />
    <path d="M12 32a20 20 0 0 1 40 0z" fill="#4FB2F8" />
    <rect x="19" y="38" width="26" height="15" rx="4" fill="#fff" />
    <path d="M19 44h26" stroke="#1587C9" strokeWidth="2" /><rect x="30" y="42" width="4" height="6" rx="1.5" fill="#1587C9" />
  </svg>
);

const OPTIONS: { as: LoginAs; title: string; text: string; art: ReactNode }[] = [
  { as: "teacher", title: "Teacher account", text: "I'm a teacher, or I run a school or coaching institute", art: <SchoolArt /> },
  { as: "student", title: "Student account", text: "I'm a student", art: <BagArt /> },
];

export default function AccountChooser({ title, onPick, footer }: { title: string; onPick: (as: LoginAs) => void; footer: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[520px]">
      <h1 className="font-halenoir text-3xl font-bold tracking-[-0.02em] text-[#1B1B1B] sm:text-4xl">{title}</h1>
      <p className="mt-2 text-[15px] text-[#5D6570]">Choose an account type to continue</p>
      <div className="mt-8 space-y-4">
        {OPTIONS.map((o) => (
          <button key={o.as} type="button" onClick={() => onPick(o.as)}
            className="group flex w-full items-center gap-4 rounded-2xl border border-[#D5D9DF] bg-white p-5 text-left hover:border-[#111111] hover:bg-[#F7F8FA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111] focus-visible:ring-offset-2 sm:gap-6 sm:p-6">
            {o.art}
            <span className="min-w-0 flex-1">
              <span className="block text-[17px] font-bold text-[#1B1B1B]">{o.title}</span>
              <span className="mt-1 block text-[14px] text-[#5D6570]">{o.text}</span>
            </span>
            <ArrowRight className="h-5 w-5 shrink-0 text-[#5D6570] group-hover:text-[#111111]" aria-hidden="true" />
          </button>
        ))}
      </div>
      <div className="mt-6 space-y-2 text-sm font-medium text-[#5D6570]">{footer}</div>
    </div>
  );
}
