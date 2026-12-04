import {useEffect,useMemo,useState} from 'react';
import {createProjectCloud} from './lib/cloud';
import {historyDay} from './lib/historyPolicy';

export const ozonTaxRegimes = {
  'usn-income':'УСН «Доходы»',
  'ausn-income':'АУСН «Доходы»',
};

const blank = {regime:'',rate:'',vatRate:''};
const fieldClass = 'w-40 rounded-lg border border-[#DCE1E8] bg-white px-2.5 py-1.5 text-sm text-[#1E2023]';
const parseRate = value => {
  const text = String(value).trim().replace(',','.');
  return /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : NaN;
};

function MonthlyTaxForm({cloud,settingKey,accountId}) {
  const [values,setValues] = useState(blank);
  const [loaded,setLoaded] = useState(false);
  const [saving,setSaving] = useState(false);
  const [message,setMessage] = useState('');
  useEffect(() => {
    let active = true;
    cloud.fetchSetting(settingKey).then(saved => {
      if (!active) return;
      if (saved && Object.hasOwn(ozonTaxRegimes,saved.regime)) setValues(saved);
      setLoaded(true);
    }).catch(() => { if (active) setMessage('Не удалось загрузить налоговые ставки.'); });
    return () => {active = false;};
  },[cloud,settingKey]);

  const rate = parseRate(values.rate);
  const vatRate = values.regime === 'ausn-income' ? 0 : parseRate(values.vatRate);
  const valid = Object.hasOwn(ozonTaxRegimes,values.regime) && [rate,vatRate].every(value => value >= 0 && value <= 100);
  const change = (key,value) => {
    setValues(previous => ({...previous,[key]:value}));
    setMessage('');
  };
  const save = async event => {
    event.preventDefault();
    if (!loaded || saving || !valid) return;
    setSaving(true);
    setMessage('');
    try {
      const {error} = await cloud.upsertSetting(settingKey,{regime:values.regime,rate,vatRate});
      if (error) throw error;
      window.dispatchEvent(new Event('ozon-rnp-tax-saved'));
      setMessage('Сохранено');
    } catch {
      setMessage('Не удалось сохранить налоговые ставки.');
    } finally {setSaving(false);}
  };
  return <form className="space-y-3" onSubmit={save}>
    <p className="text-xs text-[#636877]">Кабинет Ozon · {accountId}</p>
    <fieldset disabled={!loaded || saving} className="space-y-2.5">
      <label className="flex items-center justify-between gap-2 text-sm">Режим
        <select aria-label="Режим" className={fieldClass} value={values.regime} onChange={event=>change('regime',event.target.value)}>
          <option value="">Не выбран</option>
          {Object.entries(ozonTaxRegimes).map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <label className="flex items-center justify-between gap-2 text-sm">Ставка налога, %
        <input className={fieldClass} inputMode="decimal" value={values.rate} onChange={event=>change('rate',event.target.value)} />
      </label>
      {values.regime !== 'ausn-income' && <label className="flex items-center justify-between gap-2 text-sm">НДС, %
        <input className={fieldClass} inputMode="decimal" value={values.vatRate} onChange={event=>change('vatRate',event.target.value)} />
      </label>}
      <button type="submit" disabled={!valid} className="rounded-lg bg-[#1E2023] px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40">Сохранить</button>
    </fieldset>
    <p className="text-xs text-[#636877]" role="status">{message}</p>
  </form>;
}

export default function OzonRnpTaxSettings({project,accountId}) {
  const cloud = useMemo(() => createProjectCloud(project),[project]);
  const [month,setMonth] = useState(() => historyDay().slice(0,7));
  if (!accountId) return <p className="text-sm text-[#636877]">Подключите кабинет Ozon в интеграциях.</p>;
  const settingKey = `ozRnpTax:${accountId}:${month}`;
  return <div className="space-y-3">
    <h3 className="text-sm font-semibold">Налоговые ставки Ozon</h3>
    <label className="flex items-center justify-between gap-2 text-sm">Месяц
      <input type="month" className={fieldClass} value={month} onChange={event=>setMonth(event.target.value)} />
    </label>
    {/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(month) && <MonthlyTaxForm key={project+settingKey} cloud={cloud} settingKey={settingKey} accountId={accountId} />}
  </div>;
}
