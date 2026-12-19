import { useId, useState } from "react"

// Text box with an accessible autocomplete list of symbols (combobox + listbox):
// arrow keys move, Enter picks, Escape closes, the mouse works too. The parent
// owns the suggestions; onPick(suggestion) runs when one is chosen.
export function SymbolCombobox({ id, label, value, onChange, suggestions, onPick, placeholder, inputClassName = "", className = "", icon, children }) {
  const listId = useId()
  const [nav, setNav] = useState({ list: null, idx: -1 })
  const [dismissed, setDismissed] = useState(null)
  const idx = nav.list === suggestions ? nav.idx : -1
  const n = suggestions.length
  const open = n > 0 && dismissed !== suggestions

  const move = (d) => setNav({ list: suggestions, idx: idx === -1 && d < 0 ? n - 1 : (idx + d + n) % n })
  const onKey = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!n) return
      e.preventDefault()
      if (!open) { setDismissed(null); return }
      move(e.key === "ArrowDown" ? 1 : -1)
    } else if (e.key === "Enter" && open && idx >= 0) {
      e.preventDefault(); onPick(suggestions[idx])
    } else if (e.key === "Escape" && open) {
      e.preventDefault(); setDismissed(suggestions)
    }
  }

  return (
    <div className={`fm-combo ${className}`}>
      <label htmlFor={id} className="sr-only">{label}</label>
      {icon}
      <input id={id} className={`fm-input ${inputClassName}`} value={value} autoComplete="off" spellCheck={false}
        onChange={e => { onChange(e.target.value); setDismissed(null) }} onKeyDown={onKey}
        onBlur={() => setDismissed(suggestions)} onFocus={() => setDismissed(null)}
        role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && idx >= 0 ? `${listId}-${idx}` : undefined} placeholder={placeholder} />
      {children}
      {open && (
        <ul id={listId} role="listbox" className="fm-combo-list" aria-label="Matching assets">
          {suggestions.map((s, i) => (
            <li key={s.symbol} id={`${listId}-${i}`} role="option" aria-selected={i === idx} className="fm-combo-opt"
              onMouseDown={e => e.preventDefault()} onClick={() => onPick(s)}>
              <span className="fm-combo-name">{s.name}</span>
              <span className="fm-combo-tags"><span className="fm-tag">{s.symbol}</span>{s.exchange && <span className="fm-tag ex">{s.exchange}</span>}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
