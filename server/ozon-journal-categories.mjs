import names from './ozon-accrual-types.json' with {type:'json'};

const typeGroups = {
  fees:[1,22,26,63,66,69,140],
  logistics:[2,6,9,12,13,16,17,21,28,29,30,38,39,40,42,43,44,45,53,56,58,59,62,64,65,67,68,71,73,77,82,84,85,86,88,
    97,98,99,100,101,103,105,106,107,108,109,110,111,112,113,114,115,120,121,122,123,124,131,132,133,134,135,136,137,138,142,143,144,145,146],
  ads:[3,4,5,19,23,33,36,41,47,48,49,50,54,55,61,70,74,75,87,95,96,116,119,130],
  services:[18,20,24,27,34,35,37,46,51,52,60,76,78,79,80,102,117,118,125,126,127,128,141],
  other:[57,129],
};
const types = new Map(Object.entries(typeGroups).flatMap(([group,ids])=>ids.map(id=>[id,group])));
const titles = new Map([...types].map(([id,group])=>[names[id],group]));
titles.set('Дополнительная упаковка, упаковка партнёрами и материалы','logistics');
const kinds = {
  sale:'sales',refund:'sales',realization:'sales',buyout:'buyouts',buyoutReturn:'buyouts',
  commission:'fees',acquiring:'fees',advertising:'ads',logistics:'logistics',compensation:'other',
};

export function journalCategory(row) {
  return types.get(row.typeId) ?? kinds[row.kind] ?? titles.get(row.title) ??
    (row.scope==='account'?'services':'other');
}
