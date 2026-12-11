import { Image as ImageIcon } from "lucide-react";

export function Segments({ label, options, value, onChange, disabled = false, className = "" }) {
  return <div role="group" aria-label={label} className={"ap-segments " + className}>
    {options.map(([id, text, Icon]) =>
      <button key={String(id)} type="button" disabled={disabled} aria-pressed={id === value}
        onClick={() => onChange(id)} title={text}>
        {Icon && <Icon aria-hidden="true" size={15} />}{text}
      </button>
    )}
  </div>;
}

export function Switch({ label, checked, onChange, title, className = "" }) {
  return <button type="button" role="switch" aria-checked={!!checked} title={title}
    className={"ap-switch " + className} onClick={() => onChange(!checked)}>
    <span>{label}</span><span className="ap-track" aria-hidden="true" />
  </button>;
}

export function Choices({ label, options, selected, onChange, max, clear, className = "" }) {
  return <fieldset className={"ap-choices " + className}>
    <legend className="sr-only">{label}</legend>
    {clear && <button type="button" className="ap-clear" disabled={!selected.length} onClick={() => onChange([])}>Все</button>}
    {options.map(([id, text, avatar]) => {
      const checked = selected.includes(id);
      return <label key={id}>
        <input type="checkbox" checked={checked} disabled={!checked && max != null && selected.length >= max}
          onChange={() => onChange(checked ? selected.filter(value => value !== id) : [...selected, id])} />
        {avatar}<span>{text}</span>
      </label>;
    })}
  </fieldset>;
}

export function ProductLabel({ code, name, image }) {
  return <span className="ap-product">
    {image ? <img src={image} alt="" loading="lazy" decoding="async" />
      : <span className="ap-thumbnail"><ImageIcon size={16} aria-hidden="true" /></span>}
    <span className="min-w-0">
      <span className="ap-code">{code || "—"}</span>
      <span className="ap-name" title={name || undefined}>{name || "Без названия"}</span>
    </span>
  </span>;
}
