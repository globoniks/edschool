import { Link } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import SiteChrome from '../components/site/SiteChrome';
import Pricing, { usePriceList } from '../components/site/Pricing';
import { usePageMeta } from '../hooks/usePageMeta';
import { DEMO_MAIL } from '../lib/company';
import { formatRupees } from '../utils/dates';

/**
 * Public homepage, for the people who buy and run the software. The features are
 * told through one school day, in the order they happen.
 *
 * Copy rule: every claim describes something the application does today. There
 * are no customer counts, logos or testimonials because we have none to show
 * yet (see NEEDS_YOUR_DECISION.md). The screenshots are the real product with a
 * made-up school in it.
 */

const screen = (name: string) => `${import.meta.env.BASE_URL}screens/${name}.webp`;

interface Hour { time: string; title: string; body: string; shot?: { name: string; alt: string } }

const DAY: Hour[] = [
  {
    time: '7:10',
    title: 'The bus sets off',
    body: 'The driver starts the trip on a phone. Parents of the children on that bus follow it on a map, and stop calling the office.',
  },
  {
    time: '8:15',
    title: 'Roll call',
    body: 'Teachers mark the class on their own phone. When a child is absent, their parents get a notification as the register is saved.',
    shot: { name: 'attendance', alt: 'Attendance screen on a phone: a list of students, each with Present, Absent, Late and Excused buttons' },
  },
  {
    time: '8:40',
    title: 'A teacher is away',
    body: 'The office sees which periods need cover and who is free then. The substitute is notified, and no teacher is booked twice.',
  },
  {
    time: '10:30',
    title: 'The fee counter opens',
    body: 'Record cash, UPI or bank payments against each student, with part payments, discounts and receipts. Parents can also pay online, into your own Razorpay account.',
  },
  {
    time: '12:45',
    title: 'A child goes home early',
    body: 'The front desk issues a gate pass and the parents are told at once. If the person at the gate is not a guardian on record, the desk is warned.',
  },
  {
    time: '2:30',
    title: 'Homework goes out',
    body: 'Set it once for the class. Parents see it with its due date, and get an alert if it is still pending when that date comes near.',
  },
  {
    time: '6:30',
    title: 'Parents catch up',
    body: 'Fees due, attendance, homework, marks and notices for their own child, on one screen. It runs in the browser, so there is nothing to install.',
    shot: { name: 'parent', alt: 'Parent home screen on a phone, showing fees due, attendance, alerts and homework for one child' },
  },
];

const INCLUDED = [
  { group: 'Office', items: ['Admission enquiries', 'Student and staff records', 'Import from a spreadsheet (CSV)', 'Transfer, bonafide and character certificates', 'Visitors and gate passes', 'Library', 'Leave requests', 'Holiday calendar'] },
  { group: 'Teaching', items: ['Student and staff attendance', 'Timetables', 'Teacher substitutions', 'Homework and submissions', 'Exams, marks and report cards', 'Syllabus progress', 'Class photos'] },
  { group: 'Money and transport', items: ['Fee structures and dues', 'Receipts, discounts and scholarships', 'Online fee payment', 'Fee reminders', 'Buses, routes and stops', 'Live bus tracking'] },
  { group: 'Everyone', items: ['Announcements', 'Messages to a parent or a class', 'Browser notifications', "Your school's name and logo", 'Access set for each person', 'Record of who changed what', 'CSV export'] },
];

const SAFETY = [
  { title: 'Each school is separate', body: "Every request is limited to the signed-in person's own school. One school cannot open another's records." },
  { title: 'Parents see their own children', body: 'Nobody else\'s marks, fees or bus. A teacher sees the classes they teach.' },
  { title: 'Staff see what their job needs', body: 'The fee clerk, the HR office and the exam cell each get their own access. No shared admin password.' },
  { title: 'Changes leave a trail', body: 'Marks, fees, student records and permissions record who changed them and when. Nobody can edit that record in the app.' },
  { title: 'No advertising, no selling', body: "Children's data is used to run the school and for nothing else." },
  { title: 'Your data leaves with you', body: 'Export students, staff, exams and fees at any time. When you leave, we erase the rest.' },
];

const QUESTIONS = [
  { q: 'How do we move our student records in?', a: 'Save your list as a CSV file and import it, then assign classes in bulk. During your trial we will help you get the columns right.' },
  { q: 'What if a parent has no smartphone or never signs in?', a: 'Attendance, fees and records work the same for the school. On the Plus plan, fee reminders reach such parents by WhatsApp or SMS, as long as you have their number and their consent.' },
  { q: 'What if a student joins in the middle of the year?', a: 'Add them. Students are counted when you pay, and new ones are counted at your next renewal. If your school grows by more than a tenth in the year, we may ask you to pay for the difference.' },
  { q: 'What happens if we do not renew?', a: 'Nothing is charged. Your data is kept for 90 days so that you can export it or come back, and then it is erased.' },
  { q: 'Can we use our own name and logo?', a: "Yes, on every plan. Once people sign in, they see your school's name and logo." },
  { q: 'Who is responsible for student data under the DPDP Act?', a: 'The school decides what is collected and why, so it is the data fiduciary. We process the data on its instructions. Our data processing terms set out both sides, and they apply to every school from the start.' },
];

export default function Landing() {
  usePageMeta(
    'Globoniks Schools: school management software, priced per student',
    'Attendance, fees, exams, homework, messages and live bus tracking in one system for Indian schools. Every module included, priced per student.',
    '/'
  );
  const perStudent = usePriceList().data?.plans.find((p) => p.perStudent && p.interval === 'YEARLY');

  return (
    <SiteChrome>
      <section className="site-ruled overflow-hidden">
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-20 pt-14 sm:px-6 lg:min-h-[calc(100vh-4rem)] lg:grid-cols-[1fr_1.15fr] lg:pb-24 lg:pt-16">
          <div className="site-rise border-l-2 border-[var(--margin)] pl-5 sm:pl-8">
            <h1 className="text-[clamp(3rem,7vw,5.25rem)]">One register for the whole school</h1>
            <p className="mt-6 max-w-lg bg-white text-xl leading-relaxed">
              Attendance, fees, exams, homework, messages and the school bus. One system for the office, teachers, parents and drivers.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href={DEMO_MAIL} className="site-cta">Book a demo</a>
              <Link to="/#pricing" className="site-cta is-plain">See prices</Link>
            </div>
            <p className="mt-5 min-h-[1.7rem] w-fit bg-white">
              {perStudent && <>From {formatRupees(perStudent.pricePaise / 100)} per student a year. Free for 30 days.</>}
            </p>
          </div>
          <figure className="site-rise site-rise-late relative lg:-mr-24">
            <img
              src={screen('dashboard')}
              width={1600}
              height={1025}
              alt="Admin dashboard showing student and teacher numbers, attendance, fees collected, and charts of attendance and monthly fees"
              className="site-shot w-full rounded-lg"
            />
            <img
              src={screen('parent')}
              width={640}
              height={1313}
              alt=""
              className="site-shot absolute -bottom-10 left-4 hidden w-[24%] rounded-xl sm:block lg:-left-8"
            />
            <figcaption className="mt-3 text-right text-base lg:pr-24">Real screens, with a made-up school</figcaption>
          </figure>
        </div>
      </section>

      <section id="day" className="scroll-mt-16 border-t-2 border-brand-900 py-20 md:py-28">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="max-w-3xl text-4xl sm:text-6xl">What it does, from the first bus to the evening</h2>
          <ol className="site-day mt-14">
            {DAY.map((h) => (
              <li key={h.time} className="grid gap-x-16 gap-y-2 border-t border-[var(--rule)] py-8 md:grid-cols-[7.5rem_1fr] md:py-10">
                <p className="site-display text-3xl font-semibold tabular-nums md:text-4xl">{h.time}</p>
                <div className={h.shot ? 'grid gap-8 md:grid-cols-[1fr_15rem] md:gap-12' : ''}>
                  <div className="max-w-xl">
                    <h3 className="text-2xl font-bold md:text-3xl">{h.title}</h3>
                    <p className="mt-2 text-lg">{h.body}</p>
                  </div>
                  {h.shot && (
                    <div className="site-shot h-80 overflow-hidden rounded-xl md:h-96">
                      <img src={screen(h.shot.name)} width={640} height={1313} alt={h.shot.alt} loading="lazy" className="w-full" />
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="included" className="scroll-mt-16 border-t-2 border-brand-900 py-20 md:py-28">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="text-4xl sm:text-6xl">Every module, on every plan</h2>
          <div className="mt-12 grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
            {INCLUDED.map(({ group, items }) => (
              <div key={group}>
                <h3 className="border-b-2 border-[var(--margin)] pb-2 text-2xl font-bold">{group}</h3>
                <ul>{items.map((i) => <li key={i} className="border-b border-[var(--rule)] py-2.5">{i}</li>)}</ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      <Pricing />

      <section id="privacy" className="on-ink scroll-mt-16 bg-brand-900 py-20 text-brand-100 md:py-28">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="max-w-3xl text-4xl sm:text-6xl">Children's records need care</h2>
          <ul className="mt-12 grid gap-x-12 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
            {SAFETY.map((s) => (
              <li key={s.title}>
                <h3 className="text-2xl font-bold">{s.title}</h3>
                <p className="mt-2">{s.body}</p>
              </li>
            ))}
          </ul>
          <p className="mt-12">
            Read the <Link className="underline underline-offset-4" to="/privacy">privacy policy</Link> and the{' '}
            <Link className="underline underline-offset-4" to="/data-processing">data processing terms</Link>, written with India's
            Digital Personal Data Protection Act in mind.
          </p>
        </div>
      </section>

      <section id="questions" className="scroll-mt-16 py-20 md:py-28">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-[1fr_1.8fr]">
          <h2 className="text-4xl sm:text-6xl lg:sticky lg:top-28 lg:self-start">Questions schools ask</h2>
          <div className="border-t-2 border-brand-900">
            {QUESTIONS.map((f) => (
              <details key={f.q} className="group border-b border-[var(--rule)]">
                <summary className="site-display flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-xl font-semibold">
                  {f.q}
                  <ChevronDown className="h-6 w-6 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
                </summary>
                <p className="max-w-2xl pb-6 text-lg">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="site-ruled border-t-2 border-brand-900 py-20 md:py-28">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="max-w-3xl text-5xl sm:text-7xl">See it with your own school's data</h2>
          <p className="mt-6 max-w-xl bg-white text-xl">We will set up a free trial, help your office import the student list, and show everyone how it works.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href={DEMO_MAIL} className="site-cta">Book a demo</a>
            <Link to="/contact" className="site-cta is-plain">Contact us</Link>
          </div>
        </div>
      </section>
    </SiteChrome>
  );
}
