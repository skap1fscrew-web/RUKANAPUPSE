// Воронка и лента заказов WB имеют разный состав. Воронку сопоставляем
// только по nmID, включая явный ноль. Цены покупателя берём отдельно.
export function wbFunnelOrder(funnel,nm) {
 const item=funnel?.complete===true && nm ? funnel.items?.[String(nm).trim()] : null;
 if(!Number.isSafeInteger(item?.orders)||item.orders<0||
    !Number.isSafeInteger(item.amountCents)||item.amountCents<0)return null;
 return {units:item.orders,sum:item.amountCents/100};
}

// Существующая модель WB: комиссия, эквайринг и ДРР от цены до СПП,
// налог от цены после СПП. Правки сценария не отправляются на маркетплейс.
const number=value=>value===''||value==null?NaN:parseFloat(String(value).replace(/\s/g,'').replace(',','.'));
export function wbEconomics(product){
 const price=number(product.price),cost=number(product.cost),spp=number(product.spp),commission=number(product.commission),acquiring=number(product.acquiring),tax=number(product.taxRate),drr=number(product.drr),base=number(product.logistics),coefficient=number(product.whCoeff),buyback=number(product.buyback);
 const zero=value=>Number.isNaN(value)?0:value;
 const afterSpp=price*(1-zero(spp)/100);
 const logistics=product.wbLogisticsMode==='manual'?number(product.logisticsManualWb):Number.isNaN(base)||Number.isNaN(buyback)||buyback<=0?NaN:(base*(Number.isNaN(coefficient)?1:coefficient/100))/(buyback/100)+(base/(buyback/100)-base);
 const expenses={cost,logistics:zero(logistics),commission:price*zero(commission)/100,acquiring:price*zero(acquiring)/100,tax:afterSpp*zero(tax)/100,advertising:price*zero(drr)/100};
 // Сохраняем прежний расчёт карточки для неполных параметров;
 // мини-калькулятор показывает результат только при valid=true.
 const total=Number.isNaN(cost)||Number.isNaN(price)?NaN:Object.values(expenses).reduce((sum,value)=>sum+value,0);
 const profit=price-total,retention=1-(zero(commission)+zero(acquiring)+zero(drr))/100-(1-zero(spp)/100)*zero(tax)/100;
 const rates=[spp,commission,acquiring,tax];
 const valid=price>0&&cost>=0&&(product.wbLogisticsMode==='manual'?Number.isFinite(logistics)&&logistics>=0:base>=0&&coefficient>=0&&buyback>0&&buyback<=100&&[base,coefficient,buyback].every(Number.isFinite))&&drr>=0&&[price,cost,drr,...rates].every(Number.isFinite)&&rates.every(value=>value>=0&&value<=100);
 return{valid,afterSpp,logistics,expenses,total,profit,roi:cost>0?profit/cost*100:NaN,margin:price>0?profit/price*100:NaN,targetPrice:roi=>Number.isFinite(cost)&&retention>0?(cost*(1+roi)+zero(logistics))/retention:NaN};
}

const metricNumber=v=>v==null||String(v).trim()===''?null:Number(String(v).replace(/\s/g,'').replace(',','.'));
export function wbOrderMetric(sums,nm,code,day){
 const key=Object.hasOwn(sums,`${nm}:${day}:n`)?`${nm}:${day}`:`${code}:${day}`,units=metricNumber(sums[key+':n']),sum=metricNumber(sums[key]),buyer=metricNumber(sums[key+':f']),priced=metricNumber(sums[key+':fn']);
 const before=units>0&&sum>0?sum/units:null,after=units>0&&buyer>=0&&buyer!=null&&priced===units?buyer/units:null;
 return{units,sum,buyer,priced,before,after,discount:before>0&&after!=null?(before-after)/before*100:null};
}
