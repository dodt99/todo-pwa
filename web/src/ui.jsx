import { UpDown } from './icons.jsx';

/** Rows in one rounded block, like a group in iOS Settings. */
export function Group({ label, note, children }) {
  return (
    <section class="group">
      {label && <h3>{label}</h3>}
      <div class="cells">{children}</div>
      {note && <p class="note">{note}</p>}
    </section>
  );
}

/** Animates between nothing and its natural height. */
export function Reveal({ open, children }) {
  return (
    <div class={`reveal ${open ? 'open' : ''}`} inert={!open}>
      <div>{children}</div>
    </div>
  );
}

/** Shows the chosen option as plain text; tapping anywhere on the row opens the system picker. */
export function SelectCell({ label, value, options, onChange }) {
  const current = options.find(([v]) => String(v) === String(value));
  return (
    <label class="cell tap">
      <span class="cell-label">{label}</span>
      <span class="cell-value" aria-hidden="true">
        {current?.[1]}
        <UpDown size={16} />
      </span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {options.map(([v, l]) => (
          <option value={v}>{l}</option>
        ))}
      </select>
    </label>
  );
}

export function SwitchCell({ label, detail, checked, disabled, onChange }) {
  return (
    <label class="cell">
      <span class="cell-label">
        {label}
        {detail && <small>{detail}</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        class="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          // The parent decides; until it does, keep showing the current state.
          const next = e.target.checked;
          e.target.checked = checked;
          onChange(next);
        }}
      />
    </label>
  );
}

export function Segmented({ value, options, onChange, label }) {
  const index = options.findIndex(([v]) => v === value);
  return (
    <div class="segmented" role="group" aria-label={label} style={{ '--n': options.length, '--i': index }}>
      <span class="thumb" />
      {options.map(([v, l]) => (
        <button type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}
