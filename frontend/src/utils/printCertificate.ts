import { isNativeApp } from '../lib/platform';
import { saveFile } from './saveFile';

export type CertificateType = 'TRANSFER' | 'BONAFIDE' | 'CHARACTER';

export interface Certificate {
  id: string;
  type: CertificateType;
  serial: string;
  issuedAt: string;
  cancelledAt: string | null;
  cancelReason: string | null;
  student: { id: string; firstName: string; lastName: string; admissionNumber: string };
  details: {
    schoolName: string;
    schoolAddress: string | null;
    schoolPhone: string | null;
    schoolEmail: string | null;
    schoolLogo: string | null;
    studentName: string;
    admissionNumber: string;
    dateOfBirth: string;
    admissionDate: string;
    className: string | null;
    academicYear: string | null;
    guardians: { name: string; relationship: string }[];
    purpose: string | null;
    conduct: string | null;
    remarks: string | null;
    reason?: string;
    leavingDate?: string;
    duesCleared?: boolean;
  };
}

export const CERTIFICATE_NAMES: Record<CertificateType, string> = {
  TRANSFER: 'Transfer Certificate',
  BONAFIDE: 'Bonafide Certificate',
  CHARACTER: 'Character Certificate',
};

/** Names and remarks are typed by people and end up inside HTML. */
const esc = (value: unknown): string =>
  String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** One date style on the paper, whatever language the browser is set to. */
const LONG: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' };
const longDay = (d: string) => esc(new Date(d).toLocaleDateString('en-IN', { ...LONG, timeZone: 'UTC' }));

function body({ type, details: d }: Certificate): string {
  const name = `<strong>${esc(d.studentName)}</strong> (admission no. ${esc(d.admissionNumber)})`;
  const parents = d.guardians.map((g) => esc(g.name)).join(' and ');
  const child = `${name}${parents ? `, child of ${parents},` : ''}`;
  const extra = d.remarks ? `<p>${esc(d.remarks)}</p>` : '';
  if (type === 'BONAFIDE') {
    return `<p>This is to certify that ${child} is a bonafide student of this school${d.className ? `, studying in <strong>${esc(d.className)}</strong>` : ''}${d.academicYear ? ` in the academic year ${esc(d.academicYear)}` : ''}. The date of birth in our records is ${longDay(d.dateOfBirth)}.</p>
      ${d.purpose ? `<p>This certificate is issued on request for: ${esc(d.purpose)}.</p>` : ''}${extra}`;
  }
  if (type === 'CHARACTER') {
    return `<p>This is to certify that ${child} has been a student of this school since ${longDay(d.admissionDate)}. Conduct during this period: <strong>${esc(d.conduct || 'Good')}</strong>.</p>${extra}`;
  }
  const rows: [string, string][] = [
    ['Name of student', esc(d.studentName)],
    ['Admission number', esc(d.admissionNumber)],
    ['Parents / guardians', d.guardians.map((g) => `${esc(g.name)} (${esc(g.relationship)})`).join('<br>') || '—'],
    ['Date of birth', longDay(d.dateOfBirth)],
    ['Date of admission', longDay(d.admissionDate)],
    ['Class last attended', esc(d.className ?? '—')],
    ['Academic year', esc(d.academicYear ?? '—')],
    ['Date of leaving', d.leavingDate ? longDay(d.leavingDate) : '—'],
    ['Reason for leaving', esc(d.reason ?? '—')],
    ['School dues cleared', d.duesCleared ? 'Yes' : 'No'],
    ['General conduct', esc(d.conduct || 'Good')],
    ['Remarks', esc(d.remarks ?? '—')],
  ];
  return `<table>${rows.map(([k, v], i) => `<tr><td>${i + 1}.</td><td>${k}</td><td><strong>${v}</strong></td></tr>`).join('')}</table>`;
}

export function certificateHtml(certificate: Certificate): string {
  const { details: d, serial, issuedAt, cancelledAt, type } = certificate;
  const logo = d.schoolLogo ? new URL(d.schoolLogo, import.meta.env.VITE_API_URL ? new URL(import.meta.env.VITE_API_URL, window.location.origin) : window.location.origin).href : null;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(serial)}</title><style>
    @page { size: A4; margin: 18mm }
    body { font: 12pt/1.7 Georgia, 'Times New Roman', serif; color: #000; max-width: 170mm; margin: 0 auto; position: relative }
    header { text-align: center; border-bottom: 2px solid #000; padding-bottom: 10px }
    header img { max-height: 70px } header h1 { font-size: 20pt; margin: 4px 0 } header p { margin: 0; font-size: 10pt }
    h2 { text-align: center; text-transform: uppercase; letter-spacing: 2px; font-size: 15pt; margin: 28px 0 }
    .meta, .sign { display: flex; justify-content: space-between } .meta { margin-top: 12px; font-size: 11pt }
    .sign { margin-top: 90px } .sign span { border-top: 1px solid #000; padding: 4px 16px 0; font-size: 10pt }
    table { width: 100%; border-collapse: collapse } td { padding: 6px 8px; border-bottom: 1px solid #bbb; vertical-align: top }
    .void { position: absolute; top: 40%; left: 0; right: 0; text-align: center; font: bold 70pt Arial; color: rgba(200,0,0,.25); transform: rotate(-25deg) }
  </style></head><body>
    ${cancelledAt ? '<div class="void">CANCELLED</div>' : ''}
    <header>${logo ? `<img src="${esc(logo)}" alt="">` : ''}<h1>${esc(d.schoolName)}</h1>
    <p>${[d.schoolAddress, d.schoolPhone, d.schoolEmail].filter(Boolean).map(esc).join(' · ')}</p></header>
    <div class="meta"><span>No. ${esc(serial)}</span><span>Date: ${esc(new Date(issuedAt).toLocaleDateString('en-IN', LONG))}</span></div>
    <h2>${CERTIFICATE_NAMES[type]}</h2>${body(certificate)}
    <div class="sign"><span>Class teacher</span><span>School seal</span><span>Principal</span></div>
  </body></html>`;
}

/** False when the browser blocked the print window. */
export async function printCertificate(certificate: Certificate): Promise<boolean> {
  const html = certificateHtml(certificate);
  if (isNativeApp) {
    await saveFile(new Blob([html], { type: 'text/html' }), `${certificate.serial}.html`);
    return true;
  }
  const win = window.open('', '_blank');
  if (!win) return false;
  win.document.write(html);
  win.document.close();
  win.focus();
  // Give the logo a moment to arrive.
  setTimeout(() => win.print(), 400);
  return true;
}
