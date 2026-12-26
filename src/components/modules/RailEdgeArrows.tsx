'use client';

import { useEffect, useState, type RefObject } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import styles from './RailEdgeArrows.module.css';

export function RailEdgeArrows({ trackRef, label, mobileOnly = false }: {
  trackRef: RefObject<HTMLDivElement | null>;
  label: string;
  mobileOnly?: boolean;
}) {
  const [edges, setEdges] = useState({ left: false, right: false });

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const updateEdges = () => {
      const edgeTolerance = 3;
      const firstItem = track.firstElementChild;
      const maxScroll = track.scrollWidth - track.clientWidth;
      // Clear the first item before showing the back arrow, or wait for the end of a shorter rail.
      const leftThreshold = Math.min((firstItem?.clientWidth ?? 0) + edgeTolerance, maxScroll - edgeTolerance);
      const left = track.scrollLeft > edgeTolerance && track.scrollLeft >= leftThreshold;
      const right = maxScroll - track.scrollLeft > edgeTolerance;
      setEdges(previous => previous.left === left && previous.right === right ? previous : { left, right });
    };
    const resize = new ResizeObserver(updateEdges);
    resize.observe(track);
    const mutations = new MutationObserver(updateEdges);
    mutations.observe(track, { childList: true });
    track.addEventListener('scroll', updateEdges, { passive: true });
    updateEdges();
    return () => {
      resize.disconnect();
      mutations.disconnect();
      track.removeEventListener('scroll', updateEdges);
    };
  }, [trackRef]);

  function scroll(direction: 'left' | 'right') {
    const track = trackRef.current;
    if (!track || !edges[direction]) return;
    const distance = Math.round(track.clientWidth * 0.8);
    track.scrollBy({
      left: direction === 'left' ? -distance : distance,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }

  return (['left', 'right'] as const).map(direction => (
    <div key={direction} className={mobileOnly ? `${styles.edge} ${styles.mobileOnly}` : styles.edge}
      data-direction={direction} data-more={edges[direction]}>
      <button type="button" className={styles.arrow} onClick={() => scroll(direction)}
        aria-label={`Scroll ${label} ${direction}`} aria-disabled={!edges[direction]} tabIndex={edges[direction] ? 0 : -1}>
        {direction === 'left' ? <ChevronLeft size={18} aria-hidden /> : <ChevronRight size={18} aria-hidden />}
      </button>
    </div>
  ));
}
