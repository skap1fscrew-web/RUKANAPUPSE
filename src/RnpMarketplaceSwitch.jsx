import { Segments } from "./Controls";

const marketplaces = [
  { id: "wb", label: "ВБ" },
  { id: "ozon", label: "Ozon" },
  { id: "ym", label: "ЯМ" },
];

export function rnpMarketplaces(project) {
  return project === "droprise" ? marketplaces : marketplaces.slice(0, 2);
}

export default function RnpMarketplaceSwitch({ project, value, onChange, label = "Площадка РНП" }) {
  return <Segments label={label} value={value} onChange={onChange}
    options={rnpMarketplaces(project).map(({ id, label }) => [id, label])} />;
}
