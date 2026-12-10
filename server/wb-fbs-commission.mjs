import {historyDay} from './history-policy.mjs';
import {taxEntities} from './tax-entities.mjs';

const commonApi = 'https://common-api.wildberries.ru';
const cardsUrl = 'https://content-api.wildberries.ru/content/v2/get/cards/list';
const accountOwner = taxEntities.find(({wb}) => wb?.project === 'droprise').name.split(' ')[1];
const hour = 60 * 60_000;
const retryInterval = 13 * 60_000;

async function wbJson(fetcher, url, token, body) {
 const response = await fetcher(url, {
  method: body ? 'POST' : 'GET',
  headers: {Authorization:token, 'Content-Type':'application/json'},
  ...(body && {body:JSON.stringify(body)}),
  signal: AbortSignal.timeout(10_000),
 });
 if (!response.ok) throw new Error('WB_HTTP_' + response.status);
 return response.json();
}

function memoize(cache, key, clock, lifetime, load) {
 const prior = cache.get(key);
 if (prior?.until > clock()) return prior.value;
 const entry = {until:Infinity};
 entry.value = load().then(value => {
  entry.until = clock() + lifetime;
  return value;
 }, error => {
  entry.until = clock() + retryInterval;
  throw error;
 });
 cache.set(key, entry);
 return entry.value;
}

export function createWbFbsCommissionLoader({fetcher=fetch, clock=Date.now}={}) {
 let account;
 return async (pool, product) => {
  const {rows} = await pool.query("select key,value from droprise_settings where key in ('wbApiKey','wbAdKey')");
  const settings = Object.fromEntries(rows.map(({key,value}) => [key,value]));
  const tokens = [...new Set([settings.wbApiKey, settings.wbAdKey].filter(token => typeof token === 'string' && token))];
  if (!tokens.length) return {value:null, reason:'Подключите WB в настройках Дропрайса'};
  if (!account || tokens.length !== account.tokens.length || tokens.some((token,i) => token !== account.tokens[i])) {
   account = {tokens, owners:new Map(), rates:new Map(), subjects:new Map()};
  }
  const {owners,rates,subjects} = account;
  async function fromAccount(load) {
   let failure;
   for (const token of tokens) {
    try {
     const owner = await memoize(owners, token, clock, 6 * hour, () => wbJson(fetcher, commonApi + '/api/v1/seller-info', token));
     if (!owner?.name?.includes(accountOwner)) throw new Error('WB_ACCOUNT_MISMATCH');
     return await load(token);
    } catch (error) {
     failure = error;
     if (error.message === 'WB_ACCOUNT_MISMATCH' || !['WB_HTTP_401','WB_HTTP_403'].includes(error.message)) throw error;
    }
   }
   throw failure;
  }

  const nmId = String(product.wb ?? '').trim();
  const useNmId = /^[1-9]\d*$/.test(nmId);
  const code = String(product.code ?? '').trim();
  try {
   const card = await memoize(subjects, (useNmId ? 'nm:' + nmId : 'code:' + code), clock, 6 * hour, () =>
    fromAccount(async token => {
     const result = await wbJson(fetcher, cardsUrl, token, {
      settings:{cursor:{limit:100}, filter:{withPhoto:-1, textSearch:useNmId ? nmId : code}},
     });
     if (!Array.isArray(result.cards)) throw new Error('WB_CARD_RESPONSE');
     const matches = result.cards.filter(card => useNmId ? String(card.nmID) === nmId : card.vendorCode === code);
     const match = matches[0];
     if (!Number.isSafeInteger(match?.subjectID) || match.subjectID <= 0) throw new Error('WB_CARD_SUBJECT');
     if (matches.some(card => card.subjectID !== match.subjectID)) throw new Error('WB_CARD_SUBJECT_AMBIGUOUS');
     return match;
    }),
   );
   const tariff = await memoize(rates, 'fbs', clock, hour, () => fromAccount(async token => {
    const result = await wbJson(fetcher, commonApi + '/api/v1/tariffs/commission?locale=ru', token);
    if (!Array.isArray(result.report) || !result.report.length) throw new Error('WB_TARIFF_RESPONSE');
    return {report:result.report, day:historyDay(new Date(clock()))};
   }));
   const matches = tariff.report.filter(row => row.subjectID === card.subjectID);
   const value = matches[0]?.kgvpMarketplace;
   if (!Number.isFinite(value) || value < 0 || value > 100 || matches.some(row => row.kgvpMarketplace !== value)) {
    return {value:null, reason:'WB не вернул однозначный тариф FBS для предмета товара'};
   }
   const subject = matches[0]?.subjectName;
   return {value, day:tariff.day, label:subject ? 'Тариф FBS WB · ' + subject : 'Тариф FBS WB'};
  } catch (error) {
   const reason = error.message === 'WB_CARD_SUBJECT' ? 'Предмет товара в карточке WB не найден' :
    error.message === 'WB_CARD_SUBJECT_AMBIGUOUS' ? 'У карточек с этим артикулом разные предметы WB' :
    error.message === 'WB_ACCOUNT_MISMATCH' ? 'Ключ WB не соответствует кабинету ИП Капитин' :
    ['WB_HTTP_401','WB_HTTP_403'].includes(error.message) ? 'Ключ WB не даёт доступа к карточке или тарифам' :
     error.message === 'WB_HTTP_429' ? 'WB временно ограничил загрузку тарифа FBS' : 'Не удалось получить тариф FBS WB';
   return {value:null, reason};
  }
 };
}
