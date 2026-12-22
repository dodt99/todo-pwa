import { useState } from 'preact/hooks';
import { ArrowUp, Plus } from './icons.jsx';

/**
 * The bar at the bottom: type and send to add a task, or "+" to open the full form with what was typed.
 * `onAdd` resolves to true once added. `clearRef` lets the form empty the bar after saving.
 */
export function Composer({ hidden, onAdd, onDetails, clearRef }) {
  const [text, setText] = useState('');
  clearRef.current = () => setText('');

  const submit = async (e) => {
    e.preventDefault();
    const title = text.trim();
    if (!title) return;
    // Clear right away so typing the next task is not wiped when this request returns.
    setText('');
    if (!(await onAdd(title))) setText((cur) => cur || title); // put it back unless something new was typed
  };

  return (
    <form class={`composer ${hidden ? 'hidden' : ''}`} onSubmit={submit} inert={hidden}>
      <button type="button" class="icon-btn" onClick={() => onDetails(text)} aria-label="Thêm việc kèm chi tiết" title="Thêm chi tiết">
        <Plus size={24} />
      </button>
      <input
        placeholder="Việc mới"
        aria-label="Việc mới"
        value={text}
        onInput={(e) => setText(e.target.value)}
        maxLength={200}
        enterkeyhint="done"
        autocomplete="off"
      />
      <button
        class={`send ${text.trim() ? 'ready' : ''}`}
        disabled={!text.trim()}
        aria-label="Thêm"
        onMouseDown={(e) => e.preventDefault()} // keep the keyboard open for the next task
      >
        <ArrowUp size={18} />
      </button>
    </form>
  );
}
