import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { COMPANY, missingDetails, operatorName } from '../lib/company';

/**
 * The public policies. They describe what this software really does: when you
 * change what is collected, who receives it or how long it is kept, change them
 * too. Erasure is carried out with `npm run erase` in backend/.
 */

export interface Policy { title: string; description: string; intro: string; body: ReactNode }

/** Shown on every policy. Change it whenever the wording changes. */
export const EFFECTIVE = '27 December 2026';

const Mail = () => <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>;

const Table = ({ head, rows }: { head: string[]; rows: ReactNode[][] }) => (
  <table>
    <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
  </table>
);

const SubProcessors = () => (
  <Table
    head={['Who', 'What for', 'What they receive']}
    rows={[
      [COMPANY.hosting || 'Our hosting provider', 'Servers and database', 'Everything stored in the service'],
      ['Razorpay', 'Online fee payments, and payments for our plans', 'The payer\'s email, the amount, and the card, UPI or bank details entered on Razorpay\'s own form. We never see those details.'],
      ['MSG91, and WhatsApp (Meta) through it', 'Fee reminders by WhatsApp and SMS, when a school sends them', "The parent's phone number, the student's name, the amount due and the school's name"],
      ['Google Maps', 'The bus map', 'The viewer\'s IP address, and the bus and stop positions on the map'],
      ['Google Fonts', 'Lettering on our pages', "The visitor's IP address and browser type"],
      ['Google, Apple, Mozilla or Microsoft', 'Browser notifications, for people who turn them on', 'An address for the browser, and the notification in encrypted form'],
    ]}
  />
);

const Operator = () => (
  <Table
    head={['Detail', '']}
    rows={[
      ['Business', COMPANY.legalName || operatorName],
      ...(COMPANY.address ? [['Registered address', COMPANY.address]] : []),
      ...(COMPANY.gstin ? [['GSTIN', COMPANY.gstin]] : []),
      ['Email', <Mail key="m" />],
      ...(COMPANY.phone ? [['Phone', COMPANY.phone]] : []),
      ...(COMPANY.grievanceOfficer ? [['Grievance officer', COMPANY.grievanceOfficer]] : []),
    ]}
  />
);

export const POLICIES: Record<string, Policy> = {
  '/privacy': {
    title: 'Privacy policy',
    description: 'What data Globoniks Schools holds about students, parents and staff, who can see it, how long it is kept, and how to have it corrected or erased.',
    intro: 'What we hold about you or your child, who can see it, and how to have it corrected or erased.',
    body: (
      <>
        <h2>Who is responsible for your data</h2>
        <p>
          <strong>Your school is.</strong> It decides what to record about students, parents and staff, and why. Under India's Digital
          Personal Data Protection Act, 2023 (the DPDP Act) that makes the school the data fiduciary. {operatorName} runs{' '}
          {COMPANY.product} for the school and handles the data on its instructions, as its data processor. The rules for that are
          in our <Link to="/data-processing">data processing terms</Link>.
        </p>
        <p>
          We are responsible ourselves for a small amount of data: the contact and billing details of schools that buy from us or ask
          about our service, and the technical records that keep the service secure.
        </p>

        <h2>What is held</h2>
        <Table
          head={['About', 'What a school may record']}
          rows={[
            ['Students', 'Name, admission number, date of birth, gender, blood group, photo, address, phone and email; class, attendance, homework, marks and report cards; fees and payments; certificates, library loans, gate passes and the bus stop they use'],
            ['Parents and guardians', 'Name, phone, email, address, occupation, the children they are linked to, and messages with the school'],
            ['Teachers and office staff', 'Name, contact details, date of birth, gender, qualifications, photo, attendance, leave, timetable and messages'],
            ['Drivers', 'Name, contact details, blood group, licence, emergency contact, previous employer and salary; and the location of the phone during a trip'],
            ['Visitors and applicants', "Visitors' details at the front desk, and what a family gives when asking about admission"],
            ['Everyone with a login', 'Email, password (stored only as a one-way hash), last sign-in, and a record of important changes with the IP address they came from'],
          ]}
        />
        <p>A school may leave most of these fields empty, and should record only what it needs.</p>

        <h2>What it is used for</h2>
        <p>
          To run the school: teaching, attendance, fees, safety, transport, and talking to parents. We also use it to keep the service
          working and secure, and to help a school that asks us for support. We do not sell personal data, show advertising, or use
          children's data to build profiles or to train artificial intelligence.
        </p>

        <h2>Children</h2>
        <p>
          Students do not have their own logins; parents and staff use the service. The school is responsible for telling parents what
          it records and for getting a parent's consent wherever the law requires it. Bus tracking follows the bus, through the driver's
          phone, and only during a trip. It does not follow a child's phone.
        </p>

        <h2>Who can see it</h2>
        <ul>
          <li>Parents see their own children, and the bus their child rides.</li>
          <li>Teachers see the classes they teach.</li>
          <li>Office staff see what the school has given them access to. School administrators see the whole school.</li>
          <li>Drivers see their own route and the students on it.</li>
          <li>A few of our own staff can reach the data when they need to run the service or a school asks for help.</li>
        </ul>
        <p>
          Uploaded photos and files open through a long, random web address. Anyone given that address can open the file without
          signing in, so please do not pass these links on.
        </p>

        <h2>Companies that help us</h2>
        <p>These companies receive only what their part needs. Some of them handle data outside India.</p>
        <SubProcessors />
        <p>We may also have to give data to a court or authority when the law requires it.</p>

        <h2>What is stored on your device</h2>
        <p>
          We set no advertising or tracking cookies and use no analytics service. Your browser keeps what is needed to keep you signed
          in, copies of our pages so that they open quickly, and whether you dismissed the prompt to install the app. Razorpay and
          Google may store things of their own when a payment form or a map opens. Signing out ends your session on that device.
        </p>
        <p>
          The Android and iOS apps ask for the camera or photos when you attach a picture, and for location only from drivers. During a
          trip the driver's location is shared even while the screen is off, and it stops when the trip ends.
        </p>

        <h2>How long it is kept</h2>
        <Table
          head={['Data', 'Kept']}
          rows={[
            ['School records, including bus trips', 'While the school uses the service, or until the school asks us to erase them'],
            ["Everything, after a school's plan ends", '90 days, so that the school can export it or come back. It is then erased within 30 days.'],
            ['Backups', 'Erased data can remain in backups until they are replaced, for up to 90 days'],
            ['Our invoices and payment records', 'As long as tax law requires'],
          ]}
        />
        <p>Some school records must be kept by law, so a school may refuse to erase them. It has to tell you if so.</p>

        <h2>How it is protected</h2>
        <p>
          Every request is limited to the signed-in person's own school. Passwords are hashed, repeated wrong passwords are blocked, and
          a school's payment keys are encrypted. Changes to marks, fees, student records and permissions are logged. No system is
          perfectly safe. If data is exposed, we tell the schools concerned within 48 hours of confirming it, so that they can inform
          parents and the Data Protection Board of India.
        </p>

        <h2>Your rights</h2>
        <p>
          You can ask what is held about you or your child, have it corrected or erased, withdraw consent, and name someone to act for
          you. Ask your school first: it can check who you are and change most records at once. If you write to us instead, we pass the
          request to the school within 7 days and help it to answer. To close an account, see <Link to="/delete-account">Delete an account</Link>.
        </p>
        <p>
          If you are unhappy with the answer, write to our <Link to="/contact">grievance officer</Link>. You may also complain to the
          Data Protection Board of India once you have tried us.
        </p>

        <h2>Changes</h2>
        <p>We post changes here with a new date, and tell school administrators at least 30 days before any that matter.</p>
      </>
    ),
  },

  '/terms': {
    title: 'Terms of service',
    description: 'The agreement between a school and the operator of Globoniks Schools: trials, prices, responsibilities, data and liability.',
    intro: 'The agreement between your school and us.',
    body: (
      <>
        <h2>Who this is between</h2>
        <p>
          These terms are between {operatorName} ("we") and the school, trust or company that signs up ("the school"). The person who
          signs up confirms that they may do so for the school. Parents, teachers and drivers use the service through their school and
          must follow the rules under "Using it fairly".
        </p>

        <h2>Trial, plans and prices</h2>
        <ul>
          <li>A new school may try the service free for 30 days. We do not ask for a card.</li>
          <li>Prices are on our <Link to="/#pricing">price list</Link>. GST is added where it applies, and the full amount is shown before you pay.</li>
          <li>Plans priced per student count the school's active students on the day of payment, subject to the plan's minimum.</li>
          <li>Students who join later are counted at the next renewal. If the number of active students rises by more than 10% during a paid period, we may ask the school to pay for the difference for the rest of it.</li>
          <li>Plans are paid in advance and do not renew by themselves. Paying early never loses days already paid for.</li>
          <li>A new price applies from the school's next payment, never to a period already paid for.</li>
          <li>WhatsApp and SMS messages are limited to the number in the plan each calendar month. Unused messages do not carry over.</li>
        </ul>
        <p>Cancelling and refunds are covered in <Link to="/refunds">Refunds and cancellation</Link>.</p>

        <h2>What the school is responsible for</h2>
        <ul>
          <li>Having the right to record the data it enters, and giving parents and staff the notices, and getting the consents, that the law requires.</li>
          <li>Having each parent's consent before sending WhatsApp or SMS reminders.</li>
          <li>Giving each person their own login with the access they need, and removing people who leave.</li>
          <li>Checking marks, fees and certificates before relying on them. The school must make sure that its transfer certificates follow the format of its board.</li>
        </ul>

        <h2>Using it fairly</h2>
        <p>Nobody may use the service to:</p>
        <ul>
          <li>open or try to open data that is not theirs, share a login, or get around the limits on access;</li>
          <li>upload or send anything unlawful, abusive, obscene or harmful to a child, or anything that breaks someone's privacy or copyright;</li>
          <li>send spam, spread malware, or overload the service;</li>
          <li>copy or resell the service.</li>
        </ul>
        <p>Report misuse through our <Link to="/contact">contact page</Link>. We may remove such content or suspend a login, and tell the school why.</p>

        <h2>Online fee payments</h2>
        <p>
          Fees that parents pay online go directly from Razorpay to the school's own Razorpay account. We never hold this money and take
          no share of it. Razorpay's terms and charges apply between Razorpay and the school. Questions about a fee, or a refund of one,
          are for the school.
        </p>

        <h2>Data</h2>
        <p>
          The school's data belongs to the school. We use it only to provide the service, as our{' '}
          <Link to="/data-processing">data processing terms</Link> and <Link to="/privacy">privacy policy</Link> describe. The data
          processing terms are part of this agreement.
        </p>

        <h2>Our side</h2>
        <p>
          We will run the service with reasonable skill and care, fix faults as quickly as we reasonably can, and tell schools ahead of
          planned maintenance. We cannot promise that it will never be interrupted: it also depends on internet and phone networks and
          on other companies' services. Bus positions can be late or missing, so they must not be the only means of keeping a child safe.
        </p>
        <p>The software, its design and our name stay ours. The school may use them while its plan or trial runs.</p>

        <h2>Ending the agreement</h2>
        <p>
          The school may stop at any time. We may end the agreement with 60 days' notice and refund the unused part of the period paid
          for, or suspend the service at once for serious misuse or where the law requires it. Data is kept for 90 days after the end so
          that the school can export it, and is then erased.
        </p>

        <h2>Liability</h2>
        <p>
          Neither side is liable for loss it could not reasonably have foreseen, or for events outside its control. Our total liability
          in any 12 months is limited to what the school paid us in those 12 months. Nothing here limits liability that the law does not
          allow to be limited.
        </p>

        <h2>Law and disputes</h2>
        <p>
          Indian law applies. We will first try to settle any dispute by talking. If that fails after 30 days, the courts
          {COMPANY.city ? ` of ${COMPANY.city} ` : ' where our business is registered '}decide.
        </p>

        <h2>Changes</h2>
        <p>We tell school administrators at least 30 days before a change to these terms that matters. A school that does not agree may leave before it takes effect, with a refund of the unused part of its plan.</p>
      </>
    ),
  },

  '/refunds': {
    title: 'Refunds and cancellation',
    description: 'How schools cancel a plan or get a refund, and how parents get a school fee refunded.',
    intro: 'For schools that pay us, and for parents who paid a school fee online.',
    body: (
      <>
        <h2>If you paid a school fee</h2>
        <p>
          The money went to your school, not to us. Please ask the school office for a refund, with the receipt or Razorpay payment
          number. The school decides under its own fee rules, and Razorpay returns the money to the card, UPI or bank account you used.
        </p>
        <p>
          If money left your account but the fee still shows as due, wait an hour and look again. If it has not changed, give the school
          office the payment number.
        </p>

        <h2>If your school pays for a plan</h2>
        <Table
          head={['Situation', 'What happens']}
          rows={[
            ['You cancel within 30 days of your first payment', 'Full refund, including GST'],
            ['You cancel later', 'No refund. The service continues until the end of the period you paid for.'],
            ['You do not renew', 'Nothing is charged. Plans never renew by themselves.'],
            ['You were charged twice, or the wrong amount', 'We return the extra amount in full'],
            ['We end the service or your agreement without fault on your side', 'We refund the unused part of the period'],
          ]}
        />
        <p>
          To cancel or ask for a refund, a school administrator writes to <Mail /> with the school's name and the payment number from
          the Plan and billing page. We answer within 3 working days and send approved refunds to the original payment method within 10
          working days. Your bank may take a few days more.
        </p>

        <h2>Delivery</h2>
        <p>
          {COMPANY.product} is an online service and nothing is shipped. A trial starts when we send the administrator's login, and a
          paid plan starts as soon as the payment is confirmed.
        </p>
      </>
    ),
  },

  '/data-processing': {
    title: 'Data processing terms',
    description: 'How Globoniks Schools processes personal data for a school: instructions, security, sub-processors, breaches, requests and erasure.',
    intro: 'Part of the agreement with every school. The school is the data fiduciary under the DPDP Act, and we are its data processor.',
    body: (
      <>
        <h2>What we process, and why</h2>
        <p>
          Personal data of students, parents, staff, drivers, applicants and visitors, of the kinds listed in our{' '}
          <Link to="/privacy">privacy policy</Link>, in order to provide the service, for as long as the agreement lasts and the 90 days after it.
        </p>

        <h2>What we commit to</h2>
        <ul>
          <li>We process the data only on the school's instructions, which are this agreement, what its users do in the service, and what it asks of us in writing.</li>
          <li>We do not sell it, advertise with it, or use it for purposes of our own.</li>
          <li>Only people who need access have it, and they are bound to keep it confidential.</li>
          <li>We help the school to answer requests from parents and staff, and to show that it follows the law.</li>
        </ul>

        <h2>What the school commits to</h2>
        <ul>
          <li>It has a lawful basis for the data it enters and gives parents and staff a clear notice.</li>
          <li>It gets verifiable consent from a parent before processing a child's data, except where the law exempts it. The exemption for schools covers tracking for educational activities and for safety. It is not a general exemption for all student data.</li>
          <li>It turns off logins that are no longer needed and enters only data that it needs.</li>
        </ul>

        <h2>Security</h2>
        <ul>
          <li>Each school's data is separated, and every request is checked against the user's school and role.</li>
          <li>Passwords are stored as one-way hashes, and changing one signs out every device. Repeated failed sign-ins are blocked.</li>
          <li>Each school's Razorpay keys are stored encrypted.</li>
          <li>Marks, fees, student records, permissions and account changes are written to a log that cannot be edited in the service.</li>
          <li>Uploaded files are checked for type and stored under random addresses. Those addresses are not protected by a sign-in.</li>
        </ul>

        <h2>Other companies we use</h2>
        <p>The school agrees to the companies below. We remain responsible to the school for what they do for us.</p>
        <SubProcessors />
        <p>
          We tell school administrators at least 30 days before adding or replacing one. A school that objects may leave, with a refund
          of the unused part of its plan. Each school has its own agreement with Razorpay for the fees it collects.
        </p>

        <h2>If something goes wrong</h2>
        <p>
          We tell the school within 48 hours of confirming a breach of its data: what happened, whose data and what kind, the likely
          effect, and what we are doing about it. We send more as we learn it. The school informs the Data Protection Board and the
          people affected, and we help it to do so.
        </p>

        <h2>Requests from parents and staff</h2>
        <p>The school can correct most records itself. We forward requests that reach us within 7 days, and carry out an erasure within 30 days of the school's written instruction.</p>

        <h2>At the end</h2>
        <p>
          The school can export its students, staff, exams and fees as CSV files at any time, and may ask us for the rest. We erase
          everything within 30 days after the 90-day period, or sooner if the school asks, and confirm it in writing. Copies in backups
          are gone within a further 90 days. We keep only what the law requires.
        </p>

        <h2>Checking on us</h2>
        <p>Once a year, or after a breach, the school may ask for written answers about how we protect its data. We reply within 30 days.</p>
      </>
    ),
  },

  '/delete-account': {
    title: 'Delete an account',
    description: 'How a parent, teacher, driver or school asks for a Globoniks Schools account and its data to be deleted.',
    intro: `How to have your ${COMPANY.product} account, on the website or in the app, deleted along with its data.`,
    body: (
      <>
        <h2>Parents, teachers and drivers</h2>
        <p>Your school created your account, so the school has to approve its deletion.</p>
        <ul>
          <li>Ask the school office to delete your account. You do not need to give a reason.</li>
          <li>Or write to <Mail /> from the email address you sign in with, and name your school. We pass your request to the school within 7 days.</li>
        </ul>
        <p>Your account and data are erased within 30 days of the school's approval.</p>

        <h2>What is erased, and what stays</h2>
        <Table
          head={['Account', 'Erased', 'Kept']}
          rows={[
            ['Parent', 'Login, profile, contact details and messages', "Your child's school records, which belong to the school's records of the child"],
            ['Student record', 'Attendance, homework, marks, fees, certificates and photo. Parents with no other child at the school go too.', 'Class photos that the teacher shared, unless you ask for them to be removed'],
            ['Teacher', 'Login, messages and personal details', 'Homework and timetables you made, without your name'],
            ['Driver', 'Login, driver record, trips and location history', 'Nothing about you'],
          ]}
        />
        <p>
          The school may have to keep some records by law, such as fee receipts and admission registers. It will tell you if so. Erased
          data can remain in backups for up to 90 days.
        </p>

        <h2>Schools</h2>
        <p>An administrator writes to <Mail />. Please export what you need first, because this cannot be undone.</p>
      </>
    ),
  },

  '/contact': {
    title: 'Contact and complaints',
    description: 'How to reach Globoniks Schools, and how complaints and privacy requests are handled.',
    intro: 'Who we are, and what happens when you write to us.',
    body: (
      <>
        <h2>Our details</h2>
        <Operator />

        <h2>Parents: your school is quicker</h2>
        <p>For a forgotten password, a fee, a mark or a wrong detail, please contact your school office. We cannot see who you are, so we cannot change these for you.</p>

        <h2>Complaints</h2>
        <p>
          Write to {COMPANY.grievanceOfficer ? `our grievance officer, ${COMPANY.grievanceOfficer},` : 'our grievance officer'} at <Mail /> with
          "Complaint" in the subject. Tell us what happened and where: the school, the page and the date. Do not send passwords, card
          numbers or children's records by email.
        </p>
        <Table
          head={['What', 'When']}
          rows={[
            ['We confirm that we have your complaint', 'Within 24 hours'],
            ['We resolve it, or explain why we need longer', 'Within 7 days'],
            ['Intimate images, or someone pretending to be another person', 'We act within 2 hours of your report'],
            ['We pass a privacy request to your school', 'Within 7 days'],
          ]}
        />

        <h2>Security problems</h2>
        <p>If you find a weakness in our service, write to the same address with "Security" in the subject. Please do not open other people's data or publish the problem before we have fixed it. We will not take action against anyone who reports in good faith.</p>
      </>
    ),
  },
};

export const DRAFT_NOTE = missingDetails.length > 0
  ? `Draft, not yet in force. Still to be added: ${missingDetails.join(', ')}.`
  : null;
