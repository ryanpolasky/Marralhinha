import React, { useLayoutEffect, useRef, useState } from 'react';

// Text that would get cut off gently scrolls to its end, pauses, and scrolls back instead of showing "…"
export default function Marquee({ className = '', children, compact = false }) {
  const outer = useRef(null);
  const inner = useRef(null);
  const [shift, setShift] = useState(0);
  const [scale, setScale] = useState(1);

  useLayoutEffect(() => {
    const measure = () => {
      if (!outer.current || !inner.current) return;
      const available = outer.current.clientWidth;
      const natural = inner.current.scrollWidth;
      const ratio = compact && natural ? available / natural : 0;
      const tighten = ratio >= 0.9 && ratio < 1;
      setScale(tighten ? ratio : 1);
      setShift(tighten ? 0 : Math.max(0, Math.ceil(natural - available)));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(outer.current);
    observer.observe(inner.current);
    return () => observer.disconnect();
  }, [children, compact]);

  const scrolling = shift > 1;
  return (
    <span
      ref={outer}
      className={`marquee ${className}${scrolling ? ' scrolling' : ''}`}
      // Roughly constant reading speed: longer overflow, longer loop
      style={scrolling ? { '--shift': `-${shift + 6}px`, '--dur': `${Math.max(5, 3 + shift / 18)}s` } : undefined}
    >
      <span ref={inner} className="marquee-inner" style={scale < 1 ? { transform: `scaleX(${scale})`, transformOrigin: 'left' } : undefined}>
        {children}
      </span>
    </span>
  );
}
