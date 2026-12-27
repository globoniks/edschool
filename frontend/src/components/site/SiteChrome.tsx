import { ReactNode, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import Logo, { LogoMark } from '../Logo';
import { COMPANY, DEMO_MAIL, operatorName } from '../../lib/company';
import { isNativeApp } from '../../lib/platform';
import { POLICY_LINKS } from '../../content/policyLinks';
import '../../styles/site.css';

const NAV = [
  { to: '/#day', label: 'A school day' },
  { to: '/#included', label: "What's included" },
  { to: '/#pricing', label: 'Pricing' },
  { to: '/#privacy', label: 'Safety' },
  { to: '/#questions', label: 'Questions' },
];

/** Header, footer and scrolling shared by the homepage and the policy pages. */
export default function SiteChrome({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { pathname, hash, key } = useLocation();

  useEffect(() => {
    setOpen(false);
    const target = hash && document.getElementById(hash.slice(1));
    if (target) target.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [pathname, hash, key]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="site min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:bg-brand-900 focus:px-4 focus:py-2 focus:text-white">
        Skip to content
      </a>

      <header className="safe-area-inset-top sticky top-0 z-50 border-b-2 border-brand-900 bg-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/" aria-label={`${COMPANY.product}, home`}>
            <Logo variant="compact" size="md" vendor />
          </Link>
          {/* The apps have no homepage to jump around in. */}
          {!isNativeApp && (
            <nav aria-label="Main" className="hidden gap-7 lg:flex">
              {NAV.map((l) => (
                <Link key={l.to} to={l.to} className="font-medium text-brand-900 underline-offset-8 hover:underline">{l.label}</Link>
              ))}
            </nav>
          )}
          <div className="flex items-center gap-2 sm:gap-4">
            <Link to="/login" className="whitespace-nowrap px-2 py-2 font-semibold text-brand-900 underline-offset-8 hover:underline">Sign in</Link>
            {!isNativeApp && (
              <>
                <a href={DEMO_MAIL} className="site-cta hidden sm:inline-flex">Book a demo</a>
                <button
                  type="button"
                  className="-mr-2 flex h-11 w-11 items-center justify-center text-brand-900 lg:hidden"
                  aria-expanded={open}
                  aria-controls="site-menu"
                  aria-label={open ? 'Close menu' : 'Open menu'}
                  onClick={() => setOpen(!open)}
                >
                  {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
                </button>
              </>
            )}
          </div>
        </div>
        {open && (
          <nav id="site-menu" aria-label="Main" className="border-t border-brand-100 px-4 pb-5 pt-2 sm:px-6 lg:hidden">
            {NAV.map((l) => (
              <Link key={l.to} to={l.to} className="block border-b border-brand-100 py-3 text-lg font-medium text-brand-900">{l.label}</Link>
            ))}
            <a href={DEMO_MAIL} className="site-cta mt-5 w-full sm:hidden">Book a demo</a>
          </nav>
        )}
      </header>

      <main id="main">{children}</main>

      <footer className="on-ink bg-brand-950 text-brand-100">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr]">
          <div>
            <div className="flex items-center gap-3">
              <LogoMark className="h-10 w-10" />
              <span className="site-display text-xl font-bold !text-white">{COMPANY.product}</span>
            </div>
            <address className="mt-4 max-w-sm not-italic text-brand-200">
              {COMPANY.legalName && <p>Run by {COMPANY.legalName}</p>}
              {COMPANY.address && <p>{COMPANY.address}</p>}
              {COMPANY.gstin && <p>GSTIN {COMPANY.gstin}</p>}
              {COMPANY.phone && <p><a className="hover:underline" href={`tel:${COMPANY.phone.replace(/\s/g, '')}`}>{COMPANY.phone}</a></p>}
              <p><a className="hover:underline" href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a></p>
            </address>
          </div>
          {!isNativeApp && (
            <nav aria-label="Product">
              <h2 className="text-lg">Product</h2>
              <ul className="mt-3 space-y-1.5">
                {NAV.map((l) => <li key={l.to}><Link className="hover:underline" to={l.to}>{l.label}</Link></li>)}
                <li><Link className="hover:underline" to="/login">Sign in</Link></li>
              </ul>
            </nav>
          )}
          <nav aria-label="Policies">
            <h2 className="text-lg">Policies</h2>
            <ul className="mt-3 space-y-1.5">
              {POLICY_LINKS.map((l) => <li key={l.to}><Link className="hover:underline" to={l.to}>{l.label}</Link></li>)}
            </ul>
          </nav>
        </div>
        <p className="mx-auto max-w-6xl border-t border-white/15 px-4 py-6 text-brand-200 sm:px-6">
          © {new Date().getFullYear()} {operatorName}
        </p>
      </footer>
    </div>
  );
}
