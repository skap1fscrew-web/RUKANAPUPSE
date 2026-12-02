// Плановый калькулятор. Никаких записей цен в кабинет Ozon.
const number=(value,fallback=NaN)=>value==null||String(value).trim()===''?fallback:Number(String(value).replace(/\s/g,'').replace(',','.'));
export function ozonEconomics(product){
 const price=number(product.priceOz),cost=number(product.cost),spp=number(product.sppOz,0);
 const commission=number(product.commissionOz),acquiring=number(product.acquiringOz,1),tax=number(product.taxRateOz,0),drr=number(product.drrOz,0),brand=number(product.brandPromotionOz,0),stars=number(product.starsOz,0),packaging=number(product.packagingOz,0);
 let logistics;
 if(product.ozLogisticsMode==='manual')logistics=number(product.logisticsManualOz);
 else{const base=number(product.logisticsOz),buyout=number(product.buybackOz);logistics=base>=0&&buyout>0&&buyout<=100?base/(buyout/100)+(base/(buyout/100)-base):NaN;}
 const rates=[spp,commission,acquiring,tax,brand,stars];
 const valid=price>=0&&cost>=0&&packaging>=0&&logistics>=0&&drr>=0&&[price,cost,packaging,logistics,drr,...rates].every(Number.isFinite)&&rates.every(x=>x>=0&&x<=100);
 const afterSpp=price*(1-spp/100);
 const coefficient=1-(commission+acquiring+drr+brand+stars)/100-tax/100*(1-spp/100);
 const expenses={cost,logistics,packaging,commission:price*commission/100,acquiring:price*acquiring/100,tax:afterSpp*tax/100,advertising:price*drr/100,brand:price*brand/100,stars:price*stars/100};
 const total=valid?Object.values(expenses).reduce((sum,x)=>sum+x,0):NaN;
 const profit=price-total;
 return {valid,afterSpp:spp>=0&&spp<=100?afterSpp:NaN,logistics,expenses,total,profit,roi:cost>0?profit/cost*100:NaN,margin:price>0?profit/price*100:NaN,
  targetPrice:roi=>valid&&cost>0&&coefficient>0?(cost*(1+roi)+logistics+packaging)/coefficient:NaN};
}
