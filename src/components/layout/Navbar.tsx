import { useEffect, useRef, useState } from 'react';
import { ChevronDown, GraduationCap, LayoutDashboard, LogOut, Menu, UserCog, X } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useRouter } from '../../hooks/useRouter';
import { UserAvatar } from '../ui/UserAvatar';

export function Navbar() {
  const { profile, firebaseUser, logout } = useAuth();
  const { pathname, navigate } = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const dashboardPath =
    profile?.role === 'admin'
      ? '/admin'
      : profile?.role === 'instructor'
      ? '/instructor'
      : '/student';

  const profilePath = `${dashboardPath}?tab=profile`;
  const displayName = profile?.fullName || firebaseUser?.displayName || 'Account';
  const avatarSrc = profile?.photoURL || firebaseUser?.photoURL || undefined;

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const navItems = [
    { label: 'Home', path: '/' },
    { label: 'Courses', path: '/courses' },
    { label: 'Instructors', path: '/instructors' },
    { label: 'About', path: '/about' },
    { label: 'Blog', path: '/blog' },
    { label: 'Contact', path: '/contact' },
  ];

  const handleGo = (path: string) => {
    setMobileOpen(false);
    setMenuOpen(false);
    navigate(path);
  };

  const isNavActive = (itemPath: string) => {
    if (itemPath === '/') return pathname === '/';
    return pathname === itemPath || pathname.startsWith(`${itemPath}/`);
  };

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6 lg:gap-8">
        {/* Zone 1: Brand mark + single-line wordmark */}
        <button
          type="button"
          onClick={() => handleGo('/')}
          className="inline-flex items-center gap-2.5 font-display text-xl font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0B7A82]"
        >
          <span className="w-8 h-8 rounded-lg bg-[#0B7A82] text-white inline-flex items-center justify-center shrink-0">
            <GraduationCap className="w-4 h-4" />
          </span>
          <span>Waxbaro</span>
        </button>

        {/* Zone 2: Clean single-line navigation links */}
        <nav className="hidden lg:flex items-center gap-6" aria-label="Primary navigation">
          {navItems.map((item) => {
            const active = isNavActive(item.path);
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => handleGo(item.path)}
                className={`text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors duration-150 ${
                  active
                    ? 'border-[#0B7A82] text-[#0B7A82]'
                    : 'border-transparent text-[#334155] hover:text-[#0F172A] hover:border-slate-300'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Auth actions + mobile toggle */}
        <div className="flex items-center gap-3 shrink-0">
          {firebaseUser ? (
            <div ref={menuRef} className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                className="inline-flex items-center gap-2 pl-1.5 pr-3 py-1.5 text-sm font-semibold text-[#0F172A] bg-white border border-slate-200 rounded-full hover:border-[#0B7A82] transition-colors whitespace-nowrap shrink-0"
              >
                <UserAvatar src={avatarSrc} name={displayName} size="xs" />
                <span className="hidden sm:inline max-w-[130px] truncate">{displayName}</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-60 bg-white border border-slate-200 rounded-xl shadow-lg py-2 z-50"
                >
                  <div className="px-4 py-2.5 border-b border-slate-100 flex items-center gap-3">
                    <UserAvatar src={avatarSrc} name={displayName} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#0F172A] truncate">{displayName}</p>
                      <p className="text-xs text-slate-500 truncate">
                        {profile?.role ? profile.role.toUpperCase() : 'USER'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleGo(dashboardPath)}
                    className="w-full px-4 py-2.5 text-left text-sm text-[#334155] hover:bg-slate-50 hover:text-[#0F172A] flex items-center gap-2.5"
                  >
                    <LayoutDashboard className="w-4 h-4 text-[#0B7A82]" />
                    Dashboard
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleGo(profilePath)}
                    className="w-full px-4 py-2.5 text-left text-sm text-[#334155] hover:bg-slate-50 hover:text-[#0F172A] flex items-center gap-2.5"
                  >
                    <UserCog className="w-4 h-4 text-[#0B7A82]" />
                    Edit Profile &amp; Photo
                  </button>

                  <div className="my-1 border-t border-slate-100" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={async () => {
                      setMenuOpen(false);
                      await logout();
                      navigate('/');
                    }}
                    className="w-full px-4 py-2 text-left text-sm text-red-700 hover:bg-red-50 flex items-center gap-2.5"
                  >
                    <LogOut className="w-4 h-4" />
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => handleGo('/login')}
                className="hidden sm:inline-flex px-3 py-2 text-sm font-medium text-[#334155] hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0"
              >
                Login
              </button>
              <button
                type="button"
                onClick={() => handleGo('/register')}
                className="px-4 py-2 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] transition-colors whitespace-nowrap shrink-0"
              >
                Get Started
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="lg:hidden p-2 text-slate-700 hover:text-[#0F172A] rounded-lg border border-slate-200"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden bg-white border-t border-slate-200 px-4 py-4 space-y-1"
        >
          {navItems.map((item) => {
            const active = isNavActive(item.path);
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => handleGo(item.path)}
                className={`block w-full text-left px-3 py-2.5 text-sm font-medium rounded-lg ${
                  active ? 'bg-[#E6F5F6] text-[#0B7A82]' : 'text-[#334155] hover:bg-slate-50'
                }`}
              >
                {item.label}
              </button>
            );
          })}
          {firebaseUser ? (
            <div className="pt-2 mt-2 border-t border-slate-100 space-y-1">
              <button
                type="button"
                onClick={() => handleGo(dashboardPath)}
                className="block w-full text-left px-3 py-2.5 text-sm font-semibold text-[#0B7A82] hover:bg-slate-50 rounded-lg"
              >
                Dashboard
              </button>
              <button
                type="button"
                onClick={() => handleGo(profilePath)}
                className="block w-full text-left px-3 py-2.5 text-sm font-medium text-[#334155] hover:bg-slate-50 rounded-lg"
              >
                Edit Profile &amp; Photo
              </button>
            </div>
          ) : (
            <div className="pt-2 mt-2 border-t border-slate-100 flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleGo('/login')}
                className="flex-1 py-2.5 text-sm font-semibold text-[#0F172A] border border-slate-300 rounded-lg"
              >
                Login
              </button>
              <button
                type="button"
                onClick={() => handleGo('/register')}
                className="flex-1 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg"
              >
                Get Started
              </button>
            </div>
          )}
        </nav>
      )}
    </header>
  );
}
