import React from 'react';

export function AppMark({ size = 28 }) {
  return (
    <svg className="au-mark" width={size} height={size} viewBox="100 100 824 824" aria-hidden="true">
      <rect x="100" y="100" width="824" height="824" rx="185" fill="#191A1C" />
      <rect className="au-mark-edge" stroke="var(--brand-edge)" x="104" y="104" width="816" height="816" rx="181" fill="none" strokeWidth="8" />
      <svg x="191" y="191" width="642" height="642" viewBox="2 5 483 435" fill="#FAF9F6">
        <path transform="translate(-2,-1)" d="M28 272C31 201 79 122 155 73C220 31 289 17 347 33C378 42 397 58 413 82Q417 88 412 93C347 146 265 189 164 229C116 247 69 261 34 275Q28 277 28 272Z" />
        <path transform="translate(2,1)" d="M87 306Q86 301 92 298C156 274 216 252 276 224C348 192 408 158 450 129Q455 126 457 133C476 200 455 273 407 329C358 388 287 419 222 415C159 412 104 375 87 306Z" />
      </svg>
    </svg>
  );
}
