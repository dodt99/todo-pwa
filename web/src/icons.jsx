// Line icons on a 24px grid, drawn to sit next to text of the same colour.
const icon = (paths) =>
  function Icon({ size = 22 }) {
    return (
      <svg
        class="icon"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        {paths}
      </svg>
    );
  };

export const Search = icon(
  <>
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="M15.5 15.5 20.5 20.5" />
  </>,
);
export const Sort = icon(<path d="M4 7h16M7 12h10M10 17h4" />);
export const Plus = icon(<path d="M12 5v14M5 12h14" />);
export const ArrowUp = icon(<path d="M12 19V5M6 11l6-6 6 6" stroke-width="2.4" />);
export const Close = icon(<path d="M7 7l10 10M17 7 7 17" stroke-width="2.2" />);
export const Repeat = icon(<path d="M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19M16 3l3 3-3 3M20 13v1.5A3.5 3.5 0 0 1 16.5 18H5M8 21l-3-3 3-3" />);
export const Flame = icon(<path d="M12 3c.5 3.5 5.5 5.5 5.5 11a5.5 5.5 0 0 1-11 0c0-2 1-3.5 2-4.5.3 1.5 1 2.3 2 2.5C10.3 8.5 10.5 5.5 12 3Z" />);
export const Trash = icon(<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7M10 11v5M14 11v5" />);
export const Back = icon(<path d="M14.5 5l-7 7 7 7" stroke-width="2.2" />);
export const Chevron = icon(<path d="M9.5 6l6 6-6 6" stroke-width="2.2" />);
export const UpDown = icon(<path d="M8 9.5l4-4 4 4M8 14.5l4 4 4-4" stroke-width="2" />);
export const Clock = icon(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </>,
);

/** The tick inside a round checkbox; CSS draws it in when the box gets checked. */
export const Tick = () => (
  <svg class="tick" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 12.5l3.5 3.5L17 8.8" pathLength="1" />
  </svg>
);

export const Spinner = () => (
  <svg class="spinner" viewBox="0 0 24 24" role="img" aria-label="Đang tải">
    {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
      <path d="M12 3v4.5" transform={`rotate(${i * 45} 12 12)`} opacity={0.2 + i * 0.1} />
    ))}
  </svg>
);
