/**
 * BottomNav — Mobile only (hidden on md+)
 * Text tabs in the Paper theme: small caps labels, hairline rule, active underline.
 */
import { NavLink } from 'react-router-dom'

const TABS = [
  { to: '/',        label: 'Home',    end: true },
  { to: '/search',  label: 'Search' },
  { to: '/library', label: 'Library' },
  { to: '/liked',   label: 'Liked' },
  { to: '/mood',    label: 'Mood' },
]

export default function BottomNav() {
  return (
    <nav
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t"
      style={{
        background: 'var(--color-surface)',
        borderColor: 'var(--color-border)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      <div className="flex items-stretch h-[54px] px-2">
        {TABS.map(({ to, label, end }) => (
          <NavLink key={to} to={to} end={end} className="flex-1 flex items-center justify-center">
            {({ isActive }) => (
              <span
                style={{
                  fontSize: '.625rem',
                  letterSpacing: '.18em',
                  textTransform: 'uppercase',
                  fontWeight: 600,
                  color: isActive ? 'var(--color-text-primary)' : 'var(--color-text-muted)',
                  borderBottom: isActive ? '1px solid var(--color-brand)' : '1px solid transparent',
                  paddingBottom: '3px',
                }}
              >
                {label}
              </span>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  )
}
