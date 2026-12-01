// Плановый калькулятор. Никаких записей цен в кабинет Яндекс Маркета.
const number=(value,fallback=NaN)=>value==null||String(value).trim()===''?fallback:Number(String(value).replace(/\s/g,'').replace(',','.'));

export function yandexEconomics(product){
 const price=number(product.priceYm),cost=number(product.cost),spp=number(product.sppYm,0);
 const commission=number(product.commissionYm),acquiring=number(product.acquiringYm,1.6),tax=number(product.taxRateYm,0),drr=number(product.drrYm,0),lastMile=number(product.lastMileYm,0);
 const baseLogistics=Number.isFinite(price)?Math.min(price*.05,1000):NaN;
 let logistics;
 if(product.ymLogisticsMode==='manual')logistics=number(product.logisticsManualYm);
 else {const buyout=number(product.buybackYm);const base=baseLogistics+lastMile;logistics=base>=0&&buyout>0&&buyout<=100?base/(buyout/100)+(base/(buyout/100)-base):NaN;}
 const rates=[spp,commission,acquiring,tax,drr];
 const valid=price>=0&&cost>=0&&lastMile>=0&&logistics>=0&&[price,cost,lastMile,logistics,...rates].every(Number.isFinite)&&rates.every(x=>x>=0&&x<=100);
 const afterSpp=price*(1-spp/100);
 const expenses={cost,logistics,commission:price*commission/100,acquiring:price*acquiring/100,tax:afterSpp*tax/100,advertising:price*drr/100};
 const total=valid?Object.values(expenses).reduce((sum,x)=>sum+x,0):NaN;
 const profit=price-total;
 const variableRate=(commission+acquiring+drr)/100+tax/100*(1-spp/100);
 const targetPrice=roi=>{
  if(!valid||cost<=0||product.ymLogisticsMode==='manual')return 1-variableRate>0?(cost*(1+roi)+logistics)/(1-variableRate):NaN;
  const buyout=number(product.buybackYm)/100;
  if(!(buyout>0&&buyout<=1))return NaN;
  let low=0,high=1000000;
  for(let i=0;i<64;i++){
   const candidate=(low+high)/2,base=Math.min(candidate*.05,1000)+lastMile;
   const candidateLogistics=base*(2/buyout-1);
   const candidateProfit=candidate-(cost+candidateLogistics+candidate*variableRate);
   if(candidateProfit/cost<roi)low=candidate;else high=candidate;
  }
  return high;
 };
 return {valid,afterSpp:spp>=0&&spp<=100?afterSpp:NaN,baseLogistics,logistics,expenses,total,profit,roi:cost>0?profit/cost*100:NaN,margin:price>0?profit/price*100:NaN,targetPrice};
}
