// One quote a day: the teacher line on teacher Home, the student line on the student dashboard (only from its own
// list). Written for a4ai — no authors, no famous-person quotes, no network call. Same quote for everyone all day;
// it changes at midnight Indian time (Asia/Kolkata = UTC+5:30, no daylight saving), never on refresh.

export const TEACHER_QUOTES: readonly string[] = [
  "Somewhere, a grown-up still solves problems the way you taught them.",
  "Every doctor, engineer and artist once sat in a classroom like yours.",
  "The country's future is sitting in your class, probably on the last bench.",
  "A patient explanation today can become someone's confidence for life.",
  "You may forget the lesson. A student somewhere never will.",
  "One good question in class can outlast a hundred answers.",
  "Good teachers finish the syllabus. Great ones also start a curiosity.",
  'The child who asks "why" twice is worth slowing down for.',
  "Nations are built in many places. One of them is your classroom.",
  "Your calm on a hard day teaches as much as your lesson.",
  "A student who feels noticed starts to try.",
  "Explaining it a third time is not repetition. It is care.",
  "Marks show where a student is today. You help decide where they go next.",
  "What you teach at nine in the morning may be used forty years from now.",
  "Behind every first-generation graduate, there is often a teacher who believed early.",
  "The quiet student heard you too.",
  "A mistake corrected kindly is a lesson remembered.",
  "You are teaching people who will one day teach others.",
  "Small progress, seen by a teacher, feels big to a student.",
  'No machine can replace the moment a teacher says, "You can do this."',
  "The best classrooms are the ones where it is safe to be wrong.",
  "Today's doubt, cleared by you, is tomorrow's strong foundation.",
  "You don't just teach a subject. You show how to think.",
  "A country moves forward one well-taught class at a time.",
  "Students remember the chapter for the exam, and the teacher for life.",
  "Every red mark is also a direction.",
  "The work you do today will be visible years later.",
  "Your belief in a student often arrives before their own.",
  "A good example makes a hard idea feel like an old friend.",
  "Somebody will choose their career because of how you taught one topic.",
  "Attendance counts who came. Your teaching decides who stays curious.",
  "When a weak student improves by five marks, a whole home feels it.",
  "Teaching is planting trees whose shade others will enjoy.",
  "The future won't remember your timetable. It will show your effort.",
  "Being fair to every student is a lesson no textbook can give.",
  "The way you handle a wrong answer decides who raises a hand next.",
  "Honest citizens, careful thinkers, kind people: that is your real result sheet.",
  "Rest is part of good teaching too. Take a breath today.",
  "You will never meet everyone your teaching reaches.",
  "Thank you for showing up today. It matters to more people than you can see.",
];

export const STUDENT_QUOTES: readonly string[] = [
  "You don't have to be the best today. Just better prepared than yesterday.",
  "A doubt asked is a doubt half solved.",
  "Ten focused minutes beat an hour of half-attention.",
  "Your last test is information, not a verdict.",
  "Hard chapters become easy ones, one page at a time.",
  "Mistakes in practice save marks in the exam.",
  "Start with the question you can do. Confidence follows.",
  "Nobody understood everything the first time.",
  "Write it once in your own words. Now it is yours.",
  "Compare yourself with last month's you.",
  "The topic you are avoiding is probably the one worth twenty minutes today.",
  "Slow and clear beats fast and confused.",
  "Being stuck means you have reached the part where learning happens.",
  "Small daily practice quietly turns into big results.",
  "Read the question twice. Many marks are hiding there.",
  "Every expert was once unsure of the basics.",
  "Finish one thing before you open the next.",
  "Good sleep is part of good preparation.",
  "Explain it to a friend. If you can, you know it.",
  "Your effort counts, even on days when marks don't show it.",
  "Don't wait to feel ready. Start, and ready will catch up.",
  "A wrong answer you understand is worth more than a lucky right one.",
  "The first step is opening the book.",
  "Strong basics make every new chapter lighter.",
  "You are allowed to learn at your own pace.",
  "Curiosity is a skill. Use it today.",
  "One more try has solved a lot of problems.",
  "Revise a little today, and thank yourself next week.",
  "Asking for help is a smart move, not a weak one.",
  "Your phone can wait twenty minutes. Your goal is closer than it.",
  "Progress is often too slow to see and too real to ignore.",
  "What feels difficult today will be your warm-up one day.",
  "Neat steps help you find your own mistakes.",
  "Marks open some doors. Habits open many more.",
  "You have learned hard things before. You can do it again.",
];

const IST_OFFSET_MS = 5.5 * 3600_000;
const DAY_MS = 86_400_000;

/** Days since 1970-01-01 in Asia/Kolkata — the same number for everyone in India all day. */
export function istDayNumber(now: number = Date.now()): number {
  return Math.floor((now + IST_OFFSET_MS) / DAY_MS);
}

export function quoteOfDay(list: readonly string[], now: number = Date.now()): string {
  return list[istDayNumber(now) % list.length];
}

export const teacherQuoteOfDay = (now: number = Date.now()) => quoteOfDay(TEACHER_QUOTES, now);
export const studentQuoteOfDay = (now: number = Date.now()) => quoteOfDay(STUDENT_QUOTES, now);

/** ms until the next midnight in India (to swap the quote on a tab left open overnight) */
export function msUntilIstMidnight(now: number = Date.now()): number {
  return DAY_MS - ((now + IST_OFFSET_MS) % DAY_MS);
}
