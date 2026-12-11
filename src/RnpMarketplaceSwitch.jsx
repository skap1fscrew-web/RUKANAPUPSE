const marketplaces = [
  { id: "wb", label: "ВБ", background: "#74477F", color: "white" },
  { id: "ozon", label: "Ozon", background: "#4C80BC", color: "white" },
  { id: "ym", label: "ЯМ", background: "#F9F961", color: "#1E2023" },
];

export function rnpMarketplaces(project) {
  return project === "droprise" ? marketplaces : marketplaces.slice(0, 2);
}

export default function RnpMarketplaceSwitch({ project, value, onChange, label = "Площадка РНП" }) {
  return <div role="group" aria-label={label} className="inline-flex h-[28.8px] items-stretch rounded-lg bg-[#EDF0F4] px-0.5 py-[1.8px]">
    {rnpMarketplaces(project).map(({ id, label, background, color }) => (
      <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}
        className="flex items-center rounded-md px-3 text-xs font-semibold transition"
        style={value === id ? { background, color } : { color: "#636877" }}>{label}</button>
    ))}
  </div>;
}
