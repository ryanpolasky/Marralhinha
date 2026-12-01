import React, { useLayoutEffect, useRef, useState } from 'react';
import { TAGS } from '../game/catalog';
import { TagBadge } from './Economy';
import Marquee from './Marquee';

const GAP = 4;

export function fitChipTags(width, name, status, full, icons, overflow, minPhoneName = 0) {
  const total = icons.length;
  if (!total) return { shown: 0, firstIcon: false };
  const minimumRack = [...status, full, ...(total > 1 ? [overflow[total - 2]] : [])];
  const neededWidth = (pieces, nameWidth) => pieces.reduce((sum, piece) => sum + piece + GAP, nameWidth);
  const firstIcon = minPhoneName > 0 && neededWidth(minimumRack, minPhoneName) > width;
  for (let shown = total; shown > 0; shown--) {
    const hidden = total - shown;
    const pieces = [...status, firstIcon ? icons[0] : full, ...icons.slice(1, shown)];
    if (hidden) pieces.push(overflow[hidden - 1]);
    if (neededWidth(pieces, name) <= width) return { shown, firstIcon };
  }
  return { shown: 1, firstIcon };
}

export default function ChipName({ name, label, status, tags, compactName }) {
  const tagKey = tags.join(',');
  const statusKey = status.map(badge => badge.props.children).join(',');
  const [fit, setFit] = useState(() => ({ shown: tags.length, firstIcon: false }));
  const line = useRef(null);
  const probe = useRef(null);
  useLayoutEffect(() => {
    const row = line.current;
    const sizing = probe.current;
    if (!sizing) return undefined;
    const measure = () => {
      const available = parseFloat(getComputedStyle(row).width);
      if (!available || !row.getBoundingClientRect().width) return;
      const zoom = row.getBoundingClientRect().width / available;
      const widths = (selector) => [...sizing.querySelectorAll(selector)].map(node => node.getBoundingClientRect().width / zoom);
      const [nameWidth] = widths('.chip-probe-name');
      const [first] = widths('.chip-probe-first > *');
      const minPhoneName = row.closest('.phone-hud') ? Math.min(nameWidth, parseFloat(getComputedStyle(row).fontSize)) : 0;
      const next = fitChipTags(available, nameWidth, widths('.chip-probe-status > *'), first, widths('.chip-probe-icons > *'), widths('.chip-probe-counts > *'), minPhoneName);
      setFit(current => current.shown === next.shown && current.firstIcon === next.firstIcon ? current : next);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    observer.observe(sizing);
    return () => observer.disconnect();
  }, [label, tagKey, statusKey]);

  const shown = Math.min(Math.max(1, fit.shown), tags.length);
  const hidden = tags.slice(shown);
  return (
    <div className="chip-name chip-name-fit" ref={line} style={{ '--chip-tag-gap': `${GAP}px` }}>
      <Marquee className="chip-name-text" compact={compactName}>{name}</Marquee>
      {(tags.length > 0 || status.length > 0) && (
        <span className="chip-tag-rack">
          {tags.slice(0, shown).map((tag, i) => <TagBadge key={tag} tag={tag} small icon={i > 0 || fit.firstIcon} />)}
          {hidden.length > 0 && (
            <span className="badge chip-tag-overflow" title={hidden.map(tag => TAGS[tag].label).join(', ')}>+{hidden.length}</span>
          )}
          {status}
        </span>
      )}
      {tags.length > 0 && (
        <span className="chip-tag-probe" ref={probe} aria-hidden="true">
          <span className="chip-probe-name">{name}</span>
          <span className="chip-probe-status chip-tag-rack">{status}</span>
          <span className="chip-probe-first chip-tag-rack"><TagBadge tag={tags[0]} small /></span>
          <span className="chip-probe-icons chip-tag-rack">
            {tags.map(tag => <TagBadge key={tag} tag={tag} small icon />)}
          </span>
          <span className="chip-probe-counts chip-tag-rack">
            {tags.map((tag, i) => <span className="badge chip-tag-overflow" key={tag}>+{i + 1}</span>)}
          </span>
        </span>
      )}
    </div>
  );
}
