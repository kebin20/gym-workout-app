'use client';

import { useEffect, useRef, useState } from 'react';

export function useChartWidth() {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const measure = () => {
      if (element.clientWidth > 0) setWidth(element.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return { container, width };
}

export function weekTickIndices(count: number, plotWidth: number) {
  if (count <= 1) return new Set(count ? [0] : []);
  const intervals = Math.min(
    count - 1,
    Math.max(1, Math.floor(plotWidth / 52)),
  );
  return new Set(
    Array.from({ length: intervals + 1 }, (_, i) =>
      Math.round((i * (count - 1)) / intervals),
    ),
  );
}
