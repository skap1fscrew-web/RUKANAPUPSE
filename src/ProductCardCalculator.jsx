import { useState } from "react";
import OzonMiniCalculator from "./OzonMiniCalculator";
import WbMiniCalculator from "./WbMiniCalculator";
import YandexMiniCalculator from "./YandexMiniCalculator";

const markets = [
  { id: "wb", label: "ВБ", Calculator: WbMiniCalculator },
  { id: "ozon", label: "Ozon", Calculator: OzonMiniCalculator },
  { id: "ym", label: "ЯМ", Calculator: YandexMiniCalculator },
];

export default function ProductCardCalculator({ project, product, preferredMarket, initialDetails }) {
  const available = project === "droprise" ? markets : markets.slice(0, 2);
  const initialMarket = available.find(({ id }) => id === preferredMarket)?.id ?? "wb";
  const [selection, setSelection] = useState(() => ({ active: initialMarket, opened: [initialMarket] }));
  const selectMarket = id => setSelection(previous => ({
    active: id,
    opened: previous.opened.includes(id) ? previous.opened : [...previous.opened, id],
  }));

  return <section className="product-card-calculator rounded-2xl border border-neutral-200 bg-white p-4" aria-label="Юнит-экономика">
    <header className="product-card-calculator-heading">
      <h3>ЮНИТ-ЭКОНОМИКА</h3>
      <div className="product-card-calculator-markets" role="group" aria-label="Маркетплейс калькулятора">
        {available.map(({ id, label }) => <button key={id} type="button" data-marketplace={id}
          aria-pressed={selection.active === id} onClick={() => selectMarket(id)}>{label}</button>)}
      </div>
    </header>
    {available.filter(({ id }) => selection.opened.includes(id)).map(({ id, Calculator }) => (
      <div key={id} hidden={selection.active !== id}>
        <Calculator key={product.code} project={project} product={product} embedded
          initialDetails={initialDetails && id === initialMarket} />
      </div>
    ))}
  </section>;
}
