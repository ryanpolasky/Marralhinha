import React from 'react';
import './ChristmasHome.css';

function Sprig({ side }) {
  return (
    <svg className={`christmas-sprig ${side}`} viewBox="0 0 390 390">
      <path d="M-12 50Q92 83 145 126" fill="none" stroke="#887a49" strokeWidth="6" />
      <g stroke="#183a2c" strokeWidth="2.5" strokeLinejoin="round">
        <path fill="#386249" d="M105 104q60 14 74-20 17 36 61 32-3 29 49 41-25 15 16 51-47-24-63 0-24-31-58-21-8-35-38-33 4-32-41-50Z" />
        <path fill="#537654" d="M115 97q50 7 58-26 37 18 53-12 28 23 58 4-10 34 38 40-39 11-36 36-35-14-67 6-24-25-52-12-11-30-52-36Z" />
        <path fill="#284e3e" d="M97 104q39 24 57 6 0 37 36 47-14 23 23 52-20 16 4 60-35-33-54-14-12-41-40-40 8-37-19-53 14-29-7-58Z" />
      </g>
      <path d="M110 107q71 23 173 85m-162-94q67 17 166 5m-181 7q53 56 96 133m-64-102 15 48m17-44 60 11m-42-46 19-22" fill="none" stroke="#ada972" strokeWidth="2" strokeLinecap="round" />
      <g fill="#b84244" stroke="#692d38" strokeWidth="3">
        <circle cx="96" cy="105" r="14" /><circle cx="120" cy="114" r="15" /><circle cx="103" cy="132" r="12" />
      </g>
      <path d="M90 102q1-4 5-4m19 14q2-4 6-4m-21 22q2-3 5-3" fill="none" stroke="#e58873" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export default function ChristmasHome({ decorationOnly = false }) {
  return (
    <div className="christmas-backdrop" aria-hidden="true" data-testid={decorationOnly ? undefined : 'christmas-home'}>
      <Sprig side="left" />
      <Sprig side="right" />
    </div>
  );
}
