import { useState } from "react";
import OzonMiniCalculator from "./OzonMiniCalculator";
import WbMiniCalculator from "./WbMiniCalculator";
import YandexMiniCalculator from "./YandexMiniCalculator";
import RnpMarketplaceSwitch, { rnpMarketplaces } from "./RnpMarketplaceSwitch";

const calculators = { wb: WbMiniCalculator, ozon: OzonMiniCalculator, ym: YandexMiniCalculator };

export default function ProductCardCalculator({ project, product, draftOwner, preferredMarket, initialDetails }) {
  const available = rnpMarketplaces(project);
  const owner = draftOwner?.trim().toLowerCase();
  const initialMarket = available.find(({ id }) => id === preferredMarket)?.id ?? "wb";
  const [selection, setSelection] = useState(() => ({ active: initialMarket, opened: [initialMarket] }));
  const selectMarket = id => setSelection(previous => ({
    active: id,
    opened: previous.opened.includes(id) ? previous.opened : [...previous.opened, id],
  }));

  return <section className="product-card-calculator rounded-2xl border border-neutral-200 bg-white p-4" aria-label="Юнит-экономика">
    <header className="product-card-calculator-heading">
      <h3>ЮНИТ-ЭКОНОМИКА</h3>
      <RnpMarketplaceSwitch project={project} value={selection.active} onChange={selectMarket} label="Маркетплейс калькулятора" />
    </header>
    {selection.opened.map(id => {
      const Calculator = calculators[id];
      const draftKey = owner && product.id
        ? "allplugs.calculatorDraft:" + JSON.stringify([owner, project, product.id, id])
        : undefined;
      return <div key={id} hidden={selection.active !== id}>
        <Calculator key={draftKey ?? product.id} project={project} product={product} draftKey={draftKey} embedded manualOnly
          initialDetails={initialDetails && id === initialMarket} />
      </div>;
    })}
  </section>;
}
