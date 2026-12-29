// Контекст передаёт доверенный процесс. Клиенту доступны только аргументы отчётов.
import {limits,canCalculate} from './ai-calculator-fields.mjs';
const date={type:'string',format:'date',description:'Дата по Москве, YYYY-MM-DD'};
const code={type:'string',minLength:1,maxLength:100,description:'Артикул с ведущими нулями'};
const page={limit:{type:'integer',minimum:1,maximum:100,default:25},offset:{type:'integer',minimum:0,maximum:100000}};
const object=v=>v!==null && typeof v==='object' && !Array.isArray(v);

export function analyticsTools({project,markets,scopes,read}) {
  if (!['droprise','melori'].includes(project)) throw Error('Неизвестный проект');
  const market={type:'string',enum:markets.filter(m=>['wb','ozon'].includes(m)||m==='ym'&&project==='droprise')};
  const period={market,from:date,to:date,code};
  const range=['market','from','to'];
  const tools=[];
  function add(name,description,properties,required=[]) {
    if (!scopes.includes(name) || (properties.market && !market.enum.length)) return;
    tools.push({name:'allplugs_'+name,description:project+' · '+description+
        (properties.from?' До 31 дня включительно. Учитывай partial и coverage. Пропуски не равны нулю.':''),
      inputSchema:{type:'object',properties,required,additionalProperties:false},
      annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}});
  }
  if(canCalculate(scopes))add('calculator','Плановый расчёт по РНП. Только чтение. Один из параметров: targetMargin (прибыль / цена до СПП, %), targetRoi (прибыль / себестоимость, %), price (цена до СПП, ₽). Без цели используется цена РНП. Цель в процентах, 15 означает 15%. Ответ — цена при указанных ставках, прибыль, ROI и маржа. Суммы cost, logistics, packaging в ₽ за единицу, остальные ставки в %. packaging, brand, stars только Ozon. Передавай замены параметров только по просьбе пользователя. При missing запроси недостающие данные. Не меняет цены.',{
    market,code,...Object.fromEntries(Object.entries(limits).map(([k,maximum])=>[k,{type:'number',minimum:0,maximum}]))
  },['market','code']);
  add('summary','Сводка и топ заказов в штуках за период. Суммы в рублях. Прибыль ЯМ оценочная.',period,range);
  add('rnp','Динамика показателей по дням из графика Сводки, без ручных планов.',period,range);
  add('ads','Рекламные расходы в рублях. На ЯМ только буст.',period,range);
  add('costs','Себестоимость единицы в рублях из последнего снимка по проекту и закупочная цена в юанях из карточки. Цена последней приёмки в рублях отдельно. Учитывай дату, предварительность и пропуски.',{code,...page});
  add('products','Артикулы и названия действующих товаров.',{code,...page});
  add('stocks','Снимок остатков площадки. Отсутствие строки не означает нулевой остаток.',{market,day:date,code,...page},['market','day']);
  add('purchases',scopes.includes('costs')?'Активные партии, количество и закупочная цена за штуку в юанях, без платежей.':'Позиции активных партий и количество, без платежей.',{code,...page});
  add('tasks','Только назначенные мне задачи и стадии, без комментариев и повторяющихся задач.',page);

  const error=text=>({isError:true,content:[{type:'text',text}]});
  async function call({name,arguments:args={}}={}) {
    const schema=tools.find(t=>t.name===name)?.inputSchema;
    if (!schema || !object(args) || schema.required.some(k=>!Object.hasOwn(args,k))) return error('Проверьте инструмент и параметры');
    const params=new URLSearchParams({project});
    for (const [k,v] of Object.entries(args)) {
      if (!Object.hasOwn(schema.properties,k)) return error('Неизвестный параметр');
      const field=schema.properties[k];
      const valid=field.type==='number'?Number.isFinite(v)&&v>=0&&v<=field.maximum:field.type==='integer'?Number.isInteger(v)&&v>=field.minimum&&v<=field.maximum:
        typeof v==='string' && v.length>0 && v.length<=100 && (!field.enum || field.enum.includes(v)) &&
        (!field.format || /^\d{4}-\d{2}-\d{2}$/.test(v));
      if (!valid) return error('Проверьте параметры');
      params.set(k,v);
    }
    try {
      const response=await read('/api/ai/'+name.slice('allplugs_'.length)+'?'+params);
      if (!response.ok) return error('AllPlugs · HTTP '+response.status);
      const data=await response.json();
      if (data.project!==project || data.market!==args.market) return error('Не совпадает область отчёта');
      return {content:[{type:'text',text:JSON.stringify(data)}]};
    } catch { return error('Нет ответа AllPlugs'); }
  }
  return {tools,call};
}
