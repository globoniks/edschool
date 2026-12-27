import { Link, useLocation } from 'react-router-dom';
import SiteChrome from '../components/site/SiteChrome';
import { DRAFT_NOTE, EFFECTIVE, POLICIES } from '../content/policies';
import { POLICY_LINKS } from '../content/policyLinks';
import { usePageMeta } from '../hooks/usePageMeta';
import { COMPANY } from '../lib/company';
import NotFound from './NotFound';

export default function PolicyPage() {
  const path = useLocation().pathname.replace(/\/+$/, '');
  const policy = POLICIES[path];
  usePageMeta(`${policy?.title ?? 'Page not found'} - ${COMPANY.product}`, policy?.description ?? '', path);
  if (!policy) return <NotFound />;
  return (
    <SiteChrome>
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:px-6 md:py-20 lg:grid-cols-[15rem_1fr] lg:gap-16">
        <nav aria-label="All policies" className="site-noprint order-last lg:order-none">
          <ul className="border-t-2 border-brand-900 lg:sticky lg:top-24">
            {POLICY_LINKS.map((l) => (
              <li key={l.to} className="border-b border-[var(--rule)]">
                <Link
                  to={l.to}
                  aria-current={l.to === path ? 'page' : undefined}
                  className={`block py-2.5 text-brand-900 hover:underline ${l.to === path ? 'font-bold' : ''}`}
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <article className="min-w-0 max-w-3xl border-l-2 border-[var(--margin)] pl-5 sm:pl-8">
          <h1 className="text-4xl sm:text-6xl">{policy.title}</h1>
          <p className="mt-4 text-xl">{policy.intro}</p>
          {DRAFT_NOTE ? (
            <p role="note" className="mt-6 bg-[var(--turmeric)] p-4 font-semibold text-brand-900">{DRAFT_NOTE}</p>
          ) : (
            <p className="mt-4">In force from {EFFECTIVE}</p>
          )}
          <div className="policy">{policy.body}</div>
        </article>
      </div>
    </SiteChrome>
  );
}
