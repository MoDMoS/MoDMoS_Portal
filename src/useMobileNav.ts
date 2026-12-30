import { useCallback, useEffect, useState } from 'react';

const MOBILE_QUERY = '(max-width: 767px)';

function readStoredOpen(storageKey: string) {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw === null) return true;
    return raw === '1';
  } catch {
    return true;
  }
}

export function useMobileNav(storageKey: string) {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(MOBILE_QUERY).matches : false,
  );
  const [desktopOpen, setDesktopOpen] = useState(() => readStoredOpen(storageKey));
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia(MOBILE_QUERY);
    const onChange = () => {
      setIsMobile(mq.matches);
      if (!mq.matches) setDrawerOpen(false);
    };
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (isMobile) return;
    try {
      localStorage.setItem(storageKey, desktopOpen ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [desktopOpen, isMobile, storageKey]);

  useEffect(() => {
    if (!isMobile || !drawerOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKey);
    };
  }, [drawerOpen, isMobile]);

  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const toggleNav = useCallback(() => {
    if (isMobile) setDrawerOpen((prev) => !prev);
    else setDesktopOpen((prev) => !prev);
  }, [isMobile]);

  return {
    isMobile,
    labelsOpen: isMobile || desktopOpen,
    drawerOpen,
    toggleNav,
    closeDrawer,
  };
}
