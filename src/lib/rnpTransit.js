const dayOf = at => Number.isFinite(Date.parse(at)) ? new Date(Date.parse(at)+10800000).toISOString().slice(0,10) : null;

export function transitValue({day,market,code,nm,direction,archive,ozData,wbWay}) {
  const valid = value => Number.isSafeInteger(value) && value>=0;
  if (market==='wb') {
    const live=dayOf(wbWay?.updatedAt)===day && wbWay.v===2 && wbWay.transit?.items
      ? {...wbWay.transit,at:wbWay.updatedAt} : null;
    const saved=dayOf(archive?.at)===day && archive.items ? archive : null;
    const report=live && (!saved || Date.parse(live.at)>Date.parse(saved.at)) ? live : saved;
    if(!report)return null;
    const row=report.byCode?.[code] ?? report.items[nm];
    const value=row ? row[direction] : nm ? 0 : null;
    return valid(value)?{value,at:report.at}:null;
  }
  if(!code)return null;
  let data=archive;
  if(market==='ozon' && dayOf(ozData?.stockSnapshotAt)===day && ozData.stockCoverage?.[direction]
    && ozData.way?.[direction]?.codes && (!data?.[direction] || Date.parse(ozData.stockSnapshotAt)>Date.parse(data.at))) {
    data={at:ozData.stockSnapshotAt,[direction]:ozData.way[direction].codes};
  }
  if(dayOf(data?.at)!==day || !data[direction])return null;
  const value=Object.hasOwn(data[direction],code)?data[direction][code]:0;
  return valid(value)?{value,at:data.at}:null;
}
