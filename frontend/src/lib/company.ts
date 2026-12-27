/**
 * The business behind the site, as its policies must name it. Set these in the
 * build environment (see .env.example). Until the required ones are set, the
 * policy pages say plainly that they are a draft.
 */
const env = import.meta.env;

export const COMPANY = {
  product: 'Globoniks Schools',
  legalName: env.VITE_COMPANY_LEGAL_NAME || '',
  address: env.VITE_COMPANY_ADDRESS || '',
  /** City whose courts hear disputes. */
  city: env.VITE_COMPANY_CITY || '',
  gstin: env.VITE_COMPANY_GSTIN || '',
  phone: env.VITE_COMPANY_PHONE || '',
  email: env.VITE_COMPANY_EMAIL || 'hello@globoniks.com',
  grievanceOfficer: env.VITE_GRIEVANCE_OFFICER || '',
  /** Who runs the servers and where, e.g. "Hostinger, in Mumbai, India". */
  hosting: env.VITE_HOSTING || '',
};

/** How the policies refer to the operator. */
export const operatorName = COMPANY.legalName || 'Globoniks';

export const missingDetails: string[] = [
  !COMPANY.legalName && 'the legal name of the business',
  !COMPANY.address && 'its registered address',
  !COMPANY.grievanceOfficer && 'the name of the grievance officer',
  !COMPANY.hosting && 'who hosts the data, and where',
].filter((x): x is string => !!x);

export const mailto = (subject: string, body = '') =>
  `mailto:${COMPANY.email}?subject=${encodeURIComponent(subject)}${body && `&body=${encodeURIComponent(body)}`}`;

export const DEMO_MAIL = mailto(
  `${COMPANY.product} demo`,
  'School name:\nCity:\nNumber of students:\nA good time to call, and your number:\n'
);
