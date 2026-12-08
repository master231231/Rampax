// Minimal client-side router shim (History API) — replaces react-router-dom for the SPA.
// Only the surface the app uses: Link, NavLink, Navigate, Routes, Route, useNavigate.
'use client';
import { createContext, useContext, useEffect, useState, type AnchorHTMLAttributes, type ReactElement, type ReactNode } from 'react';

type Nav = (to: string, opts?: { replace?: boolean }) => void;
const RouterCtx = createContext<{ path: string; navigate: Nav }>({ path: '/', navigate: () => {} });

export function RouterProvider({ children }: { children: ReactNode }) {
  const [path, setPath] = useState(() => (typeof window === 'undefined' ? '/' : window.location.pathname || '/'));
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const navigate: Nav = (to, opts) => {
    if (to === window.location.pathname) return;
    if (opts?.replace) window.history.replaceState({}, '', to);
    else window.history.pushState({}, '', to);
    setPath(to);
  };
  return <RouterCtx.Provider value={{ path, navigate }}>{children}</RouterCtx.Provider>;
}

export function useNavigate(): Nav { return useContext(RouterCtx).navigate; }
export function useLocation() { return { pathname: useContext(RouterCtx).path }; }

function go(navigate: Nav, to: string, e: React.MouseEvent, replace?: boolean) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  navigate(to, { replace });
}

export function Link({ to, children, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const { navigate } = useContext(RouterCtx);
  return <a href={to} onClick={(e) => go(navigate, to, e)} {...rest}>{children}</a>;
}

export function NavLink({ to, children, className }: { to: string; children: ReactNode; className?: string | ((s: { isActive: boolean }) => string) }) {
  const { path, navigate } = useContext(RouterCtx);
  const isActive = path === to || (to !== '/' && path.startsWith(to + '/')) || (to !== '/' && path.startsWith(to));
  const cls = typeof className === 'function' ? className({ isActive }) : className;
  return <a href={to} onClick={(e) => go(navigate, to, e)} className={cls}>{children}</a>;
}

export function Navigate({ to, replace }: { to: string; replace?: boolean }) {
  const { navigate } = useContext(RouterCtx);
  useEffect(() => { navigate(to, { replace }); }, [to, replace, navigate]);
  return null;
}

/** <Routes> renders the first <Route> whose path matches. path="*" and "/" supported; no params. */
export function Routes({ children }: { children: ReactNode }) {
  const { path } = useContext(RouterCtx);
  const routes = ([] as ReactElement<RouteProps>[]).concat(children as never).filter(Boolean) as ReactElement<RouteProps>[];
  let fallback: ReactElement | null = null;
  for (const r of routes) {
    const p = r.props.path;
    if (p === '*') { fallback = r.props.element; continue; }
    if (p === path || (p !== '/' && path === p)) return <>{r.props.element}</>;
  }
  // index/root
  const root = routes.find((r) => r.props.path === '/');
  if (path === '/' && root) return <>{root.props.element}</>;
  return <>{fallback}</>;
}

interface RouteProps { path: string; element: ReactElement }
export function Route(_: RouteProps) { return null; }
