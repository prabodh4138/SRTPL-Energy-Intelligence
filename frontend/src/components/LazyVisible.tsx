import React, { useEffect, useRef, useState } from 'react';

interface LazyVisibleProps {
  children: React.ReactNode;
  className?: string;
  rootMargin?: string;
}

/**
 * Defers rendering heavy children (e.g. chart bundles) until they approach the
 * viewport. Keeps above-the-fold content light without changing visible layout.
 */
export const LazyVisible: React.FC<LazyVisibleProps> = ({
  children,
  className = 'h-full w-full',
  rootMargin = '240px',
}) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (visible) return;
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible, rootMargin]);

  return (
    <div ref={ref} className={className}>
      {visible ? children : null}
    </div>
  );
};
