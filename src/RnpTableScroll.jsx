import {useLayoutEffect, useRef} from 'react';

export default function RnpTableScroll({scrollRef, maxHeight, headerHeight, children}) {
  const trackRef = useRef(null);
  const thumbRef = useRef(null);
  const drag = useRef(null);

  useLayoutEffect(() => {
    const viewport = scrollRef.current;
    const track = trackRef.current;
    const thumb = thumbRef.current;
    const update = () => {
      const available = viewport.scrollHeight - viewport.clientHeight;
      const height = track.clientHeight;
      track.dataset.overflow = String(available > 0 && height > 0);
      if (available <= 0 || !height) return;
      const size = Math.min(height, Math.max(26, height * viewport.clientHeight / viewport.scrollHeight));
      const offset = (height - size) * Math.max(0, Math.min(1, viewport.scrollTop / available));
      thumb.style.height = `${size}px`;
      thumb.style.transform = `translateY(${offset}px)`;
    };
    viewport.addEventListener('scroll', update, {passive: true});
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    observer.observe(track);
    observer.observe(viewport.firstElementChild);
    update();
    return () => {
      viewport.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [scrollRef]);

  const scrollToPointer = event => {
    const viewport = scrollRef.current;
    const track = trackRef.current.getBoundingClientRect();
    const thumb = thumbRef.current.getBoundingClientRect();
    if (track.height <= thumb.height) return;
    const progress = (event.clientY - track.top - drag.current.offset) / (track.height - thumb.height);
    viewport.scrollTop = Math.max(0, Math.min(1, progress)) * (viewport.scrollHeight - viewport.clientHeight);
  };
  const startDrag = event => {
    if (!event.isPrimary || event.button !== 0) return;
    const thumb = thumbRef.current.getBoundingClientRect();
    const insideThumb = event.clientY >= thumb.top && event.clientY <= thumb.bottom;
    drag.current = {pointer: event.pointerId, offset: insideThumb ? event.clientY - thumb.top : thumb.height / 2};
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.dataset.dragging = 'true';
    event.preventDefault();
    if (!insideThumb) scrollToPointer(event);
  };
  const moveDrag = event => {
    if (drag.current?.pointer === event.pointerId) scrollToPointer(event);
  };
  const stopDrag = event => {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    delete event.currentTarget.dataset.dragging;
  };

  return <div className="rnp-scroll-frame border-t border-[#CBCFD8]" style={{'--rnp-scroll-header': `${headerHeight}px`}}>
    <div ref={scrollRef} className="rnp-grid-extension overflow-auto" style={{maxHeight}} tabIndex={0} role="region" aria-label="Таблица показателей РНП">
      {children}
    </div>
    <div ref={trackRef} className="rnp-scroll-track" aria-hidden="true" onPointerDown={startDrag} onPointerMove={moveDrag} onLostPointerCapture={stopDrag}>
      <div ref={thumbRef} className="rnp-scroll-thumb"/>
    </div>
  </div>;
}
