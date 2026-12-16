const plural=new Intl.PluralRules("ru-RU");
const units={one:"операция",few:"операции",many:"операций"};

// В архиве Ozon одна строка может объединять несколько операций за день.
// Сумма строки уже итоговая, умножать её на количество нельзя.
export function operationCount(row) {
  return Number.isSafeInteger(row.count)&&row.count>0?row.count:1;
}

export function operationLabel(count) {
  return count.toLocaleString("ru-RU")+" "+units[plural.select(count)];
}

function hasGaps(market,raw,scope) {
  if(market==="ozon")return !!raw.missingDays?.length ||
    (scope==="pending" && !!raw.coverage?.buyoutMissingDays?.length);
  const days=Object.values(raw.days);
  return !days.length || days.some(day=>{
    if(market==="wb")return !day.items || day.accountMissing || day.account?.incomplete ||
      (scope==="pending" && day.adsMissing);
    return !day.services || (scope==="pending" && (!day.realization || !day.logistics || day.logisticsIssues));
  });
}

function summarize(rows,gaps) {
  let count=0,cents=0,priced=0;
  for(const row of rows) {
    count+=operationCount(row);
    if(Number.isSafeInteger(row.cents)) {
      cents+=row.cents;
      priced++;
    }
  }
  const partial=gaps || priced<rows.length;
  return {rows,count,partial,cents:partial&&!priced?null:cents};
}

// В архиве нет typeId. Объединяем строки по названию услуги за весь период,
// сохраняя порядок журнала и исходные строки для расшифровки.
export function accountGroups(rows) {
  const groups=new Map();
  for(const row of rows) {
    const title=row.title?.trim().replace(/\s+/g," ")||"Без названия";
    if(!groups.has(title))groups.set(title,[]);
    groups.get(title).push(row);
  }
  return Array.from(groups,([title,entries])=>({title,...summarize(entries,false)}));
}

// Только срезы готового журнала. Они не добавляются к начислениям или прибыли.
export function journalTiles(market,raw,rows) {
  const account=[],pending=[];
  for(const row of rows) {
    if(row.scope==="account")account.push(row);
    else if(row.scope==="pending")pending.push(row);
  }
  return {
    account:summarize(account,hasGaps(market,raw,"account")),
    pending:summarize(pending,hasGaps(market,raw,"pending")),
  };
}
