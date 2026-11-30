import React from 'react';
import './ChristmasHome.css';

const PINES = [[14, 75], [60, 51], [99, 86], [147, 67], [185, 52], [236, 93], [290, 61], [338, 86]];
const FLAKES = Array.from({ length: 64 }, (_, i) => [(i * 67.73 + 9) % 360, (i * 83.41 + 4) % 780, i % 7 === 0 ? 2 : 1]);

function Pine({ x, y, h, fill = '#294a52', snow = false }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${h / 100})`}>
      <path d="M-3 0V-26h6V0z" fill="#65574e" />
      <path d="M0-100 18-69H11L24-47H16L33-18H-33L-16-47H-24L-11-69H-18Z" fill={fill} />
      {snow && <path d="M0-100 18-69 3-75-10-73ZM-11-69 3-65 11-69 24-47 10-51-5-48-22-50ZM-16-47-2-40 16-47 33-18 16-22 2-19-17-24-32-19Z" fill="#b0c3bf" />}
    </g>
  );
}

function Winter({ village = false }) {
  return (
    <svg className={village ? 'christmas-winter right' : 'christmas-winter left'} viewBox="0 0 360 780" preserveAspectRatio={village ? 'xMaxYMax meet' : 'xMinYMax meet'}>
      {PINES.map(([x, h], i) => <Pine key={x} x={x} y={620 + (i % 3) * 13} h={h} />)}
      {!village && <>
        <Pine x={23} y={780} h={282} fill="#244842" snow />
        <Pine x={110} y={745} h={190} fill="#365b52" snow />
        <Pine x={303} y={769} h={133} fill="#527569" snow />
      </>}
      {village && <>
        <path d="M233 573v-58h10v58M191 604h79v115h-79z" fill="#784f43" />
        <path d="m173 606 56-64 60 64z" fill="#e8e8d7" />
        <path d="M225 719v-42h21v42z" fill="#402f32" />
        <path d="M205 621h21v23h-21zm32 0h21v23h-21zM225 574h12v16h-12z" fill="#ffcd7c" />
        <path d="M65 662h69v54H65z" fill="#965747" />
        <path d="m53 665 43-42 48 42z" fill="#e8e8d7" />
        <path d="M75 677h16v19H75zm24 0h17v19H99z" fill="#ffcd7c" />
        <Pine x={335} y={771} h={219} fill="#244842" snow />
        <Pine x={18} y={753} h={124} fill="#527569" snow />
      </>}
      {FLAKES.map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} fill="#fff8e7" opacity={r === 1 ? '.43' : '.68'} />)}
    </svg>
  );
}

function Hearth() {
  return (
    <svg className="christmas-fire left" viewBox="0 0 430 635" preserveAspectRatio="xMinYMax meet">
      <defs>
        <pattern id="christmas-masonry" width="84" height="52" patternUnits="userSpaceOnUse">
          <rect width="84" height="52" fill="#583b35" />
          <path d="M2 2h80v22H2zM0 28h40v22H0zm44 0h40v22H44z" fill="#986052" />
          <path d="M4 4h30m23 12h23M6 47h29m12-17h21" stroke="#aa705b" strokeWidth="2" />
        </pattern>
      </defs>
      <path d="M76 0h257v630H76Z" fill="url(#christmas-masonry)" />
      <path d="M47 635V299h320v336z" fill="#6f4c43" />
      <path d="M76 635V454a131 131 0 0 1 262 0v181Z" fill="#433333" stroke="#b3826a" strokeWidth="18" />
      <path d="M102 635V465a105 105 0 0 1 210 0v170Z" fill="#261f22" />
      <path d="M134 629q-25-46 12-70 1 26 20 28-17-71 36-114-5 61 19 69 17-20 16-47 44 46 35 88 21-1 25-19 20 38-3 65z" fill="#d56d44" />
      <path d="M176 625q-9-38 20-67 4 21 16 30 14-12 18-31 28 30 25 68z" fill="#edab64" />
      <path d="m146 617 139 16m-135 0 123-18" stroke="#78473c" strokeWidth="11" strokeLinecap="round" />
      <path d="M22 288h370v26H22z" fill="#3c2b2c" />
      <path d="M20 278h375v14H20z" fill="#ab7757" />
      <path d="M40 286q51 33 114 20m104 0q64 10 120-20" fill="none" stroke="#365344" strokeWidth="15" strokeLinecap="round" />
      {[114, 172, 231, 289].map((x, i) => <g key={x} transform={`translate(${x} ${305 + (i % 2) * 4})`}>
        <path d="M0 0v17" stroke="#d3ac7b" strokeWidth="2" />
        <path d="M-11 16h43v49q0 23-23 28l-24 5q-22 3-24-18-2-16 16-22l13-4z" fill={i % 2 ? '#426454' : '#a63e3e'} transform="scale(.72)" />
        <path d="M-9 10h34v11H-9z" fill="#eddbba" />
      </g>)}
    </svg>
  );
}

function Tree() {
  return (
    <svg className="christmas-tree right" viewBox="0 0 400 640" preserveAspectRatio="xMaxYMax meet">
      <Pine x={199} y={592} h={527} fill="#264437" />
      <Pine x={202} y={556} h={503} fill="#365846" />
      <path d="m202 21 10 22 24 3-18 17 4 23-20-11-21 11 4-23-17-17 24-3Z" fill="#dcaf67" />
      <path d="M260 202q-38 32-91 33m-48 101q105-4 158-57m50 103q-102 68-228 62" fill="none" stroke="#a06d46" strokeWidth="4" />
      {[[176, 185, 10], [237, 228, 12], [140, 307, 15], [207, 323, 12], [282, 369, 15], [92, 417, 17], [228, 406, 14], [162, 451, 13], [311, 458, 18]].map(([x, y, r], i) => <g key={x}>
        <path d={`M${x} ${y - r - 7}v8`} stroke="#cfad75" strokeWidth="3" />
        <circle cx={x} cy={y} r={r} fill={['#d88b65', '#ad4f43', '#dfbc71'][i % 3]} />
        <path d={`M${x - r * .65} ${y - 2}h${r * 1.3}`} stroke="#f7dcb0" strokeWidth="2" />
      </g>)}
      <path d="M86 540h83v65H86Z" fill="#ab4e43" /><path d="M120 540h12v65h-12Z" fill="#ddba75" />
      <path d="M230 553h96v61h-96Z" fill="#b38862" /><path d="M274 553h12v61h-12Z" fill="#7c403b" />
    </svg>
  );
}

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

export default function ChristmasHome({ style }) {
  return (
    <div className="christmas-backdrop" aria-hidden="true" data-testid={`christmas-${style}`}>
      {style === 'snow' && <>
        <div className="christmas-moon" />
        <svg className="christmas-mountains" viewBox="0 0 1000 320" preserveAspectRatio="none">
          <path d="M0 111 129 78 179 126 309 36l72 58 107 13L595 0l101 87 90-46 94 67 67-8 53 38v182H0Z" fill="#405566" />
          <path d="m309 36 72 58-51-23-19 15-28-10-35 8zm286-36 101 87-66-42-37 6-36-13-26 26zm191 41 94 67-71-40-27 5-33-13z" fill="#819399" />
          <path d="M0 152q89-40 172 14t189-8q77-43 172-18t182-18q120-61 285 32v166H0Z" fill="#536c75" />
          <path d="M0 213q131-59 286-24t250-4q155-57 464 18v117H0Z" fill="#bccbc7" />
          <path d="M0 245q101-23 226 5t285-8q153-29 280 14t209-12v76H0Z" fill="#dbe3d9" />
        </svg>
        <Winter /><Winter village />
      </>}
      {style === 'hearth' && <><Hearth /><Tree /></>}
      {style === 'table' && <><Sprig side="left" /><Sprig side="right" /></>}
    </div>
  );
}
