import {useEffect,useState} from 'react';
import {taxEntities,taxRegimes,validTaxMonth,validTaxRate} from '../server/tax-entities.mjs';
import {historyDay} from './lib/historyPolicy';
import {timewebClient} from './lib/timewebClient';

const blank = {regime:'',rate:'',vatRate:''};
const fieldClass = 'h-9 min-w-0 w-full rounded-lg border border-[#DCE1E8] bg-white px-2 text-sm text-[#1E2023] [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:text-base';
const rowClass = 'items-center gap-2.5 px-4 py-3 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1.1fr)_70px_70px]';
const fieldLabelClass = 'mb-1 block text-xs text-[#636877] sm:sr-only';
const parseRate = value => {
  const text = String(value).trim().replace(',','.');
  return /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : NaN;
};
const asFields = value => value ? {regime:value.regime,rate:String(value.rate),vatRate:String(value.vatRate)} : blank;

function TaxEntityRow({entity, values, onChange}) {
  const ausn = values.regime.startsWith('ausn-');
  return <div className={rowClass + ' grid grid-cols-2 border-t border-[#DCE1E8]'}>
    <div className="col-span-2 min-w-0 sm:col-span-1">
      <strong className="block text-sm font-semibold">{entity.name}</strong>
      <span className="mt-0.5 block text-xs text-[#636877]">{entity.marketplaces}</span>
    </div>
    <label className="col-span-2 min-w-0 sm:col-span-1">
      <span className={fieldLabelClass}>Налоговый режим</span>
      <select aria-label={entity.name + ' · Налоговый режим'} className={fieldClass} value={values.regime}
        onChange={event=>onChange('regime',event.target.value)}>
        <option value="">Не выбран</option>
        {Object.entries(taxRegimes).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select>
    </label>
    {[['rate','Ставка налога, %'],['vatRate','НДС, %']].map(([key,label])=><label key={key} className="min-w-0">
      <span className={fieldLabelClass}>{label}</span>
      <input aria-label={entity.name + ' · ' + label} className={fieldClass + ' text-right tabular-nums'} inputMode="decimal"
        placeholder="—" value={values[key]} disabled={!values.regime || (key === 'vatRate' && ausn)}
        onChange={event=>onChange(key,event.target.value)} />
    </label>)}
  </div>;
}

function MonthlyTaxForm({month,readOnly,onSaving}) {
  const [saved,setSaved] = useState(null);
  const [draft,setDraft] = useState({});
  const [attempt,setAttempt] = useState(0);
  const [saving,setSaving] = useState(false);
  const [message,setMessage] = useState('');
  const [loadError,setLoadError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    timewebClient.loadTaxSettings(month,controller.signal).then(result => {
      if (!controller.signal.aborted) setSaved(result);
    }).catch(error => {
      if (controller.signal.aborted) return;
      setLoadError(true);
      setMessage(error.message);
    });
    return () => controller.abort();
  },[month,attempt]);

  const changes = Object.fromEntries(Object.entries(draft).flatMap(([id,fields]) => {
    const value = fields.regime ? {regime:fields.regime,rate:parseRate(fields.rate),vatRate:parseRate(fields.vatRate)} : null;
    const prior = saved?.[id] ?? null;
    return value?.regime === prior?.regime && value?.rate === prior?.rate && value?.vatRate === prior?.vatRate ? [] : [[id,value]];
  }));
  const changed = Object.values(changes);
  const canSave = saved && !readOnly && !saving && changed.length > 0 && changed.every(value => value === null || validTaxRate(value));

  function change(id,key,value) {
    setDraft(previous => {
      const current = previous[id] ?? asFields(saved[id]);
      let next = {...current,[key]:value};
      if (key === 'regime' && !value) next = blank;
      if (key === 'regime' && value.startsWith('ausn-')) next.vatRate = '0';
      return {...previous,[id]:next};
    });
    setMessage('');
  }

  async function save(event) {
    event.preventDefault();
    if (!canSave) return;
    setSaving(true);
    onSaving(true);
    setMessage('');
    try {
      const result = await timewebClient.saveTaxSettings(month,changes);
      setSaved(previous=>({...previous,...result}));
      setDraft({});
      window.dispatchEvent(new Event('ozon-rnp-tax-saved'));
      setMessage('Сохранено');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setSaving(false);
      onSaving(false);
    }
  }

  return <form onSubmit={save}>
    <div aria-hidden="true" className={rowClass + ' hidden bg-[#EDF0F4] text-xs font-semibold text-[#636877] sm:grid'}>
      <span>ИП и площадки</span><span>Налоговый режим</span><span>Ставка, %</span><span>НДС, %</span>
    </div>
    <fieldset disabled={!saved || readOnly || saving} className="min-w-0">
      {taxEntities.map(entity=><TaxEntityRow key={entity.id} entity={entity} values={draft[entity.id] ?? asFields(saved?.[entity.id])}
        onChange={(key,value)=>change(entity.id,key,value)} />)}
    </fieldset>
    <div className="flex items-center justify-between gap-3 border-t border-[#DCE1E8] px-4 py-3">
      <p className="text-xs text-[#636877]" role="status">{message || (readOnly ? 'Режим чтения' : !saved ? 'Загрузка…' : '')}</p>
      {loadError
        ? <button type="button" className="shrink-0 rounded-lg border border-[#DCE1E8] px-3 py-2 text-sm font-semibold"
          onClick={()=>{setLoadError(false);setMessage('');setAttempt(value=>value+1);}}>Повторить</button>
        : <button type="submit" disabled={!canSave} className="shrink-0 rounded-lg bg-[#1E2023] px-3 py-2 text-sm font-semibold text-white disabled:opacity-40 [@media(pointer:coarse)]:min-h-11">Сохранить</button>}
    </div>
  </form>;
}

export default function TaxSettings({readOnly}) {
  const [month,setMonth] = useState(() => historyDay().slice(0,7));
  const [saving,setSaving] = useState(false);
  return <section aria-label="Налоговые ставки" className="overflow-hidden rounded-2xl border border-[#DCE1E8]">
    <div className="flex flex-wrap items-end justify-between gap-3 px-4 py-4">
      <div>
        <div className="text-xs text-[#636877]">Общие настройки</div>
        <h3 className="text-base font-semibold">Налоговые ставки</h3>
      </div>
      <label className="flex items-center gap-2 text-xs text-[#636877]">Месяц
        <input type="month" className={fieldClass} value={month} disabled={saving} onChange={event=>setMonth(event.target.value)} />
      </label>
    </div>
    {validTaxMonth(month) && <MonthlyTaxForm key={month} month={month} readOnly={readOnly} onSaving={setSaving} />}
  </section>;
}
